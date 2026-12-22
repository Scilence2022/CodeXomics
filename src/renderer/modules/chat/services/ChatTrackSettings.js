class ChatTrackSettings {
  static getRestrictionSiteOverlays(chat) {
    const { app } = chat;
    if (!app?.currentChromosome) return {};
    const overlays = {};
    const { plasmidView, trackRenderer } = app;
    const tracks = app.visibleTracks ?? new Set(chat.getVisibleTracks());
    if (plasmidView?.active && plasmidView.circular) overlays.plasmid_map = plasmidView.showEnzymes === true;
    if (!plasmidView?.active && tracks.has('genes') && trackRenderer) {
      overlays.genes = trackRenderer.getTrackSettings('genes').showRestrictionSites === true;
    }
    if ((plasmidView?.active || tracks.has('sequence')) && trackRenderer) {
      overlays.sequence = trackRenderer.getTrackSettings('sequence').showRestrictionSites === true;
    }
    return overlays;
  }

  static async setRestrictionSiteVisibility(chat, visible, surface) {
    const overlays = this.getRestrictionSiteOverlays(chat);
    const surfaces = surface === undefined ? Object.keys(overlays) : [surface];
    if (!surfaces.length || surfaces.some(name => !Object.hasOwn(overlays, name))) {
      throw new Error('The requested restriction-site overlay is unavailable in the current view');
    }

    const desired = visible ?? !surfaces.some(name => overlays[name]);
    const changed = surfaces.filter(name => overlays[name] !== desired);
    for (const name of changed) {
      if (name === 'plasmid_map') {
        const view = chat.app.plasmidView;
        view.applyDisplaySettings({ ...view.displaySettings, showEnzymes: desired }, { save: true });
      } else {
        const result = await this.setTrackSettings(chat, {
          track_type: name,
          settings: { showRestrictionSites: desired },
        });
        if (!result.success) return result;
      }
    }
    return {
      success: true,
      track: 'restriction_sites',
      visible: desired,
      noChangeNeeded: changed.length === 0,
      restrictionSiteOverlays: this.getRestrictionSiteOverlays(chat),
      message: `Restriction sites ${changed.length ? 'are now' : 'were already'} ${desired ? 'enabled' : 'hidden'} on ${surfaces.join(', ')}`,
    };
  }

  // ==================== Track Settings Tools ====================

  /**
   * Get settings for a specific track type
   */
  static async getTrackSettings(chat, parameters) {
    const { track_type } = parameters;

    if (!track_type) {
      throw new Error('track_type parameter is required');
    }

    const validTrackTypes = [
      'genes',
      'primers',
      'reads',
      'sequence',
      'gc',
      'variants',
      'actions',
      'blast',
      'wigTracks',
      'sequenceLine',
    ];
    if (!validTrackTypes.includes(track_type)) {
      throw new Error(`Invalid track_type: ${track_type}. Valid types: ${validTrackTypes.join(', ')}`);
    }

    if (!chat.genomeBrowser?.trackRenderer) {
      throw new Error('TrackRenderer not available');
    }

    const settings = chat.genomeBrowser.trackRenderer.getTrackSettings(track_type);
    if (!settings || settings.error) return { success: false, error: settings?.error || 'Missing track settings' };

    return {
      success: true,
      track_type,
      settings,
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * Set settings for a specific track type
   */
  static async setTrackSettings(chat, parameters) {
    const { track_type, settings } = parameters;

    if (!track_type) {
      throw new Error('track_type parameter is required');
    }

    if (!settings || typeof settings !== 'object') {
      throw new Error('settings parameter must be an object');
    }

    const validTrackTypes = [
      'genes',
      'primers',
      'reads',
      'sequence',
      'gc',
      'variants',
      'actions',
      'blast',
      'wigTracks',
      'sequenceLine',
    ];
    if (!validTrackTypes.includes(track_type)) {
      throw new Error(`Invalid track_type: ${track_type}. Valid types: ${validTrackTypes.join(', ')}`);
    }

    if (!chat.genomeBrowser?.trackRenderer) {
      throw new Error('TrackRenderer not available');
    }

    // Get current settings and merge with new settings
    const currentSettings = chat.genomeBrowser.trackRenderer.getTrackSettings(track_type);
    const mergedSettings = { ...currentSettings, ...settings };

    // Save and apply settings
    const saved = await chat.genomeBrowser.trackRenderer.saveTrackSettings(track_type, mergedSettings);
    if (saved === false || saved?.success === false) {
      return { success: false, track_type, error: saved?.error || 'Failed to save track settings' };
    }
    const applied = await chat.genomeBrowser.trackRenderer.applySettingsToTrack(track_type, mergedSettings);
    if (applied === false || applied?.success === false) {
      return { success: false, track_type, error: applied?.error || 'Failed to apply track settings' };
    }

    return {
      success: true,
      track_type,
      updated_settings: settings,
      applied_settings: mergedSettings,
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * Get all track settings
   */
  static async getAllTrackSettings(chat, parameters = {}) {
    const trackTypes = [
      'genes',
      'primers',
      'reads',
      'sequence',
      'gc',
      'variants',
      'actions',
      'blast',
      'wigTracks',
      'sequenceLine',
    ];
    const allSettings = {};
    const trackRenderer = chat.genomeBrowser?.trackRenderer;

    if (!trackRenderer) {
      // Preserve placeholder metadata for UI consumers without claiming a live read.
      console.warn('[getAllTrackSettings] TrackRenderer not available — returning defaults');
      for (const trackType of trackTypes) {
        allSettings[trackType] = { _note: 'TrackRenderer not available; showing defaults only', height: undefined };
      }
      return {
        success: false,
        error: 'Track renderer is unavailable',
        placeholders: true,
        settings: allSettings,
        track_count: trackTypes.length,
        note: 'TrackRenderer not yet initialized. Values shown are placeholders; load a genome file first.',
        timestamp: new Date().toISOString(),
      };
    }

    for (const trackType of trackTypes) {
      try {
        allSettings[trackType] = trackRenderer.getTrackSettings(trackType) ?? { error: 'Missing settings' };
      } catch (error) {
        console.warn(`Failed to get settings for ${trackType}:`, error.message);
        allSettings[trackType] = { error: error.message };
      }
    }

    const failed = trackTypes.filter(type => allSettings[type]?.error);
    return {
      success: !failed.length,
      ...(failed.length
        ? {
            executionStatus: failed.length === trackTypes.length ? 'failed' : 'partial',
            error: `Settings unavailable for ${failed.join(', ')}`,
          }
        : {}),
      settings: allSettings,
      track_count: trackTypes.length,
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * Reset track settings to defaults
   */
  static async resetTrackSettings(chat, parameters) {
    const { track_type } = parameters;

    if (!track_type) {
      throw new Error('track_type parameter is required');
    }

    if (!chat.genomeBrowser?.trackRenderer) {
      throw new Error('TrackRenderer not available');
    }

    if (track_type === 'all') {
      // Reset all tracks
      const trackTypes = [
        'genes',
        'primers',
        'reads',
        'sequence',
        'gc',
        'variants',
        'actions',
        'blast',
        'wigTracks',
        'sequenceLine',
      ];
      const results = {};

      for (const type of trackTypes) {
        try {
          // Clear saved settings from storage
          if (chat.genomeBrowser.configManager) {
            await chat.genomeBrowser.configManager.set(`tracks.${type}.settings`, {});
          }
          localStorage.removeItem(`trackSettings_${type}`);
          chat.genomeBrowser.trackRenderer.clearTrackSettingsCache?.(type);

          // Get fresh default settings
          const defaultSettings = chat.genomeBrowser.trackRenderer.getTrackSettings(type);
          const applied = await chat.genomeBrowser.trackRenderer.applySettingsToTrack(type, defaultSettings);
          if (applied === false || applied?.success === false) throw new Error(applied?.error || 'Reset failed');

          results[type] = { success: true };
        } catch (error) {
          results[type] = { success: false, error: error.message };
        }
      }

      // Save config changes
      if (chat.genomeBrowser.configManager) {
        const saved = await chat.genomeBrowser.configManager.saveConfig();
        if (saved === false || saved?.success === false) {
          return { success: false, track_type, results, error: saved?.error || 'Failed to save track defaults' };
        }
      }

      return {
        ...this.summarizeTrackUpdates(results),
        track_type: 'all',
      };
    } else {
      // Reset specific track
      const validTrackTypes = [
        'genes',
        'primers',
        'reads',
        'sequence',
        'gc',
        'variants',
        'actions',
        'blast',
        'wigTracks',
        'sequenceLine',
      ];
      if (!validTrackTypes.includes(track_type)) {
        throw new Error(`Invalid track_type: ${track_type}`);
      }

      // Clear saved settings from storage
      if (chat.genomeBrowser.configManager) {
        await chat.genomeBrowser.configManager.set(`tracks.${track_type}.settings`, {});
      }
      localStorage.removeItem(`trackSettings_${track_type}`);
      chat.genomeBrowser.trackRenderer.clearTrackSettingsCache?.(track_type);

      // Get fresh default settings
      const defaultSettings = chat.genomeBrowser.trackRenderer.getTrackSettings(track_type);
      const applied = await chat.genomeBrowser.trackRenderer.applySettingsToTrack(track_type, defaultSettings);
      if (applied === false || applied?.success === false) throw new Error(applied?.error || 'Reset failed');

      // Save config changes
      if (chat.genomeBrowser.configManager) {
        const saved = await chat.genomeBrowser.configManager.saveConfig();
        if (saved === false || saved?.success === false) {
          return { success: false, track_type, error: saved?.error || 'Failed to save track defaults' };
        }
      }

      return {
        success: true,
        track_type,
        default_settings: defaultSettings,
        timestamp: new Date().toISOString(),
      };
    }
  }

  /**
   * Get track settings schema
   * Schema is inlined here to avoid require() calls that fail in the renderer (browser) context.
   */
  static async getTrackSettingsSchema(parameters = {}) {
    const schema = {
      genes: {
        description: 'Genes and Features Track Settings',
        settings: {
          renderingMode: { type: 'string', enum: ['svg', 'canvas'], default: 'svg', description: 'Rendering mode' },
          maxRows: { type: 'number', min: 1, max: 20, default: 6, description: 'Maximum rows for displaying features' },
          showOperonsSameRow: { type: 'boolean', default: false, description: 'Group genes in the same operon' },
          height: { type: 'number', min: 60, max: 400, default: 120, description: 'Track height in pixels' },
          geneHeight: { type: 'number', min: 12, max: 60, default: 24, description: 'Gene element height in pixels' },
          fontSize: { type: 'number', min: 8, max: 48, default: 24, description: 'Gene name font size in pixels' },
          geneNameColor: { type: 'string', format: 'color', default: '#333333', description: 'Gene name color' },
          fontFamily: { type: 'string', default: 'Arial, sans-serif', description: 'Gene name font family' },
          layoutMode: {
            type: 'string',
            enum: ['packed', 'singleRow', 'groupByType'],
            default: 'packed',
            description:
              'Layout mode: "packed" (fill first row, overflow on overlap), "singleRow" (all features on one row), "groupByType" (one row per feature type)',
          },
          highlightEffect: {
            type: 'string',
            enum: ['pulse', 'border', 'both'],
            default: 'pulse',
            description: 'Highlight effect for selected genes',
          },
          autoHighlightSequence: {
            type: 'boolean',
            default: true,
            description: 'Auto-highlight sequence region when gene is selected',
          },
          autoScrollBottomSequenceOnGeneSelect: {
            type: 'boolean',
            default: true,
            description: 'Auto-scroll Bottom Sequence Track to the selected gene when a gene is clicked',
          },
          bottomSequenceScrollMode: {
            type: 'string',
            enum: ['instant', 'smooth-nearby'],
            default: 'instant',
            description: 'Movement when automatic positioning is enabled. Smooth scrolling is limited to one screen.',
          },
          showSequence: { type: 'boolean', default: false, description: 'Show reference sequence' },
          sequenceHeight: {
            type: 'number',
            min: 15,
            max: 50,
            default: 25,
            description: 'Reference sequence height in pixels',
          },
          circularMode: {
            type: 'boolean',
            default: false,
            description: 'Enable circular browsing mode for circular genomes',
          },
          wheelZoomSensitivity: {
            type: 'number',
            min: 0.01,
            max: 0.5,
            default: 0.1,
            description: 'Mouse wheel zoom sensitivity',
          },
          overrideGlobalZoom: { type: 'boolean', default: false, description: 'Override global zoom settings' },
          maxBorderWidth: {
            type: 'number',
            min: 0.5,
            max: 5,
            default: 1,
            description: 'Maximum border width for gene elements',
          },
        },
      },
      reads: {
        description: 'Aligned Reads Track Settings',
        settings: {
          renderingMode: {
            type: 'string',
            enum: ['canvas', 'svg'],
            default: 'canvas',
            description: 'Rendering method',
          },
          showCoverage: { type: 'boolean', default: true, description: 'Show coverage visualization' },
          coverageHeight: {
            type: 'number',
            min: 30,
            max: 100,
            default: 50,
            description: 'Coverage track height in pixels',
          },
          coverageColor: { type: 'string', format: 'color', default: '#4a90e2', description: 'Coverage area color' },
          coverageStrokeColor: {
            type: 'string',
            format: 'color',
            default: '#2c5aa0',
            description: 'Coverage stroke/border color',
          },
          showReference: { type: 'boolean', default: true, description: 'Show reference sequence' },
          referenceHeight: {
            type: 'number',
            min: 15,
            max: 50,
            default: 25,
            description: 'Reference sequence height in pixels',
          },
          referenceFontSize: {
            type: 'number',
            min: 8,
            max: 20,
            default: 12,
            description: 'Reference sequence font size',
          },
          referenceFontFamily: { type: 'string', default: 'monospace', description: 'Reference sequence font family' },
          readHeight: { type: 'number', min: 2, max: 30, default: 4, description: 'Height of each read in pixels' },
          readSpacing: { type: 'number', min: 1, max: 10, default: 2, description: 'Spacing between reads in pixels' },
          forwardColor: {
            type: 'string',
            format: 'color',
            default: '#00b894',
            description: 'Forward reads fill color',
          },
          reverseColor: {
            type: 'string',
            format: 'color',
            default: '#f39c12',
            description: 'Reverse reads fill color',
          },
          pairedColor: { type: 'string', format: 'color', default: '#6c5ce7', description: 'Paired reads fill color' },
          borderColor: { type: 'string', format: 'color', default: '#ffffff', description: 'Border color for reads' },
          borderWidth: { type: 'number', min: 0, max: 3, default: 0, description: 'Border width in pixels' },
          opacity: { type: 'number', min: 0.1, max: 1, default: 0.9, description: 'Read opacity (0-1)' },
          showQualityColors: { type: 'boolean', default: false, description: 'Color reads by mapping quality' },
          showMutations: { type: 'boolean', default: false, description: 'Show mutations' },
          minMappingQuality: {
            type: 'number',
            min: 0,
            max: 60,
            default: 0,
            description: 'Minimum mapping quality filter',
          },
          showUnmapped: { type: 'boolean', default: false, description: 'Show unmapped reads' },
          showSecondary: { type: 'boolean', default: true, description: 'Show secondary alignments' },
          showSupplementary: { type: 'boolean', default: true, description: 'Show supplementary alignments' },
          height: { type: 'number', min: 100, max: 500, default: 150, description: 'Total track height in pixels' },
          enableSampling: { type: 'boolean', default: true, description: 'Enable read sampling for large datasets' },
          samplingThreshold: {
            type: 'number',
            min: 1000,
            max: 100000,
            default: 10000,
            description: 'Sampling threshold',
          },
          samplingMode: {
            type: 'string',
            enum: ['percentage', 'fixed'],
            default: 'percentage',
            description: 'Sampling mode',
          },
          samplingPercentage: { type: 'number', min: 1, max: 100, default: 20, description: 'Sampling percentage' },
          samplingCount: { type: 'number', min: 1000, max: 50000, default: 5000, description: 'Fixed sampling count' },
          showSamplingInfo: { type: 'boolean', default: true, description: 'Show sampling information' },
          showSequences: { type: 'boolean', default: true, description: 'Show read sequences when zoomed in' },
          forceSequences: { type: 'boolean', default: false, description: 'Force show sequences regardless of zoom' },
          autoFontSize: { type: 'boolean', default: true, description: 'Auto-adjust font size for sequences' },
          sequenceThreshold: {
            type: 'number',
            min: 0.1,
            max: 10,
            default: 1.0,
            description: 'Sequence display threshold (bp/px)',
          },
          sequenceFontSize: {
            type: 'number',
            min: 8,
            max: 16,
            default: 10,
            description: 'Sequence font size in pixels',
          },
          sequenceHeight: {
            type: 'number',
            min: 10,
            max: 30,
            default: 14,
            description: 'Sequence text height in pixels',
          },
          highlightMismatches: { type: 'boolean', default: true, description: 'Highlight mismatches' },
          mismatchColor: {
            type: 'string',
            format: 'color',
            default: '#ff6b6b',
            description: 'Mismatch highlight color',
          },
        },
      },
      sequence: {
        description: 'Sequence Track Settings',
        settings: {
          showIndicators: { type: 'boolean', default: true, description: 'Show gene indicator bars' },
          indicatorHeight: {
            type: 'number',
            min: 6,
            max: 20,
            default: 8,
            description: 'Indicator bar height in pixels',
          },
          indicatorOpacity: { type: 'number', min: 0.3, max: 1, default: 0.7, description: 'Indicator opacity (0-1)' },
          showStartMarkers: { type: 'boolean', default: false, description: 'Show gene start markers' },
          showEndArrows: { type: 'boolean', default: true, description: 'Show gene end arrows' },
          startMarkerWidth: { type: 'number', min: 1, max: 6, default: 3, description: 'Start marker width in pixels' },
          startMarkerHeight: {
            type: 'number',
            min: 50,
            max: 100,
            default: 85,
            description: 'Start marker height (% of bar)',
          },
          arrowSize: { type: 'number', min: 3, max: 12, default: 12, description: 'End arrow size in pixels' },
          arrowHeight: { type: 'number', min: 50, max: 100, default: 85, description: 'End arrow height (% of bar)' },
          showCDS: { type: 'boolean', default: true, description: 'Show CDS genes' },
          showRNA: { type: 'boolean', default: true, description: 'Show RNA genes' },
          showPromoter: { type: 'boolean', default: true, description: 'Show promoters' },
          showTerminator: { type: 'boolean', default: true, description: 'Show terminators' },
          showRegulatory: { type: 'boolean', default: true, description: 'Show regulatory elements' },
          showTooltips: { type: 'boolean', default: true, description: 'Show tooltips on hover' },
          showHoverEffects: { type: 'boolean', default: true, description: 'Enable hover effects' },
          cursorColor: { type: 'string', format: 'color', default: '#000000', description: 'Cursor color' },
          horizontalOffset: {
            type: 'number',
            min: -50,
            max: 50,
            default: 0,
            description: 'Horizontal offset in pixels',
          },
          verticalOffset: { type: 'number', min: -20, max: 20, default: 0, description: 'Vertical offset in pixels' },
          heightCorrection: { type: 'number', min: 50, max: 200, default: 100, description: 'Height correction (%)' },
          widthCorrection: { type: 'number', min: 50, max: 200, default: 100, description: 'Width correction (%)' },
          colorMode: {
            type: 'string',
            enum: ['uniform', 'geneColors', 'baseColors'],
            default: 'uniform',
            description: 'Color mode for DNA bases',
          },
          uniformColor: {
            type: 'string',
            format: 'color',
            default: '#000000',
            description: 'Uniform color for all bases',
          },
          intergenicColor: {
            type: 'string',
            format: 'color',
            default: '#666666',
            description: 'Intergenic region color',
          },
          geneColorOpacity: { type: 'number', min: 0.3, max: 1, default: 0.8, description: 'Gene color opacity' },
          colorA: { type: 'string', format: 'color', default: '#FF0000', description: 'Adenine color' },
          colorT: { type: 'string', format: 'color', default: '#0000FF', description: 'Thymine color' },
          colorG: { type: 'string', format: 'color', default: '#00FF00', description: 'Guanine color' },
          colorC: { type: 'string', format: 'color', default: '#FFFF00', description: 'Cytosine color' },
          colorN: { type: 'string', format: 'color', default: '#888888', description: 'Unknown base color' },
        },
      },
      gc: {
        description: 'GC Content Track Settings',
        settings: {
          contentColor: { type: 'string', format: 'color', default: '#3b82f6', description: 'GC content color' },
          skewPositiveColor: {
            type: 'string',
            format: 'color',
            default: '#10b981',
            description: 'GC skew positive color',
          },
          skewNegativeColor: {
            type: 'string',
            format: 'color',
            default: '#ef4444',
            description: 'GC skew negative color',
          },
          lineWidth: { type: 'number', min: 1, max: 5, default: 2, description: 'Line width' },
          height: { type: 'number', min: 80, max: 300, default: 140, description: 'Track height in pixels' },
        },
      },
      variants: {
        description: 'Variants Track Settings',
        settings: {
          height: { type: 'number', min: 50, max: 300, default: 80, description: 'Track height in pixels' },
          elementHeight: {
            type: 'number',
            min: 8,
            max: 30,
            default: 12,
            description: 'Variant element height in pixels',
          },
          rowSpacing: { type: 'number', min: 2, max: 20, default: 8, description: 'Row spacing in pixels' },
          colorMode: {
            type: 'string',
            enum: ['type', 'impact', 'quality', 'custom'],
            default: 'type',
            description: 'Color mode',
          },
          customColor: { type: 'string', format: 'color', default: '#e74c3c', description: 'Custom variant color' },
          snpColor: { type: 'string', format: 'color', default: '#e74c3c', description: 'SNP color' },
          indelColor: { type: 'string', format: 'color', default: '#3498db', description: 'INDEL color' },
          svColor: { type: 'string', format: 'color', default: '#9b59b6', description: 'Structural variant color' },
          highImpactColor: { type: 'string', format: 'color', default: '#e74c3c', description: 'HIGH impact color' },
          moderateImpactColor: {
            type: 'string',
            format: 'color',
            default: '#f39c12',
            description: 'MODERATE impact color',
          },
          lowImpactColor: { type: 'string', format: 'color', default: '#2ecc71', description: 'LOW impact color' },
          modifierImpactColor: {
            type: 'string',
            format: 'color',
            default: '#95a5a6',
            description: 'MODIFIER impact color',
          },
          minQuality: { type: 'number', min: 0, max: 1000, default: 0, description: 'Minimum quality score filter' },
          maxDisplayCount: {
            type: 'number',
            min: 10,
            max: 1000,
            default: 200,
            description: 'Maximum number of variants to display',
          },
          showLabels: { type: 'boolean', default: true, description: 'Show variant labels' },
          labelFontSize: { type: 'number', min: 8, max: 16, default: 10, description: 'Label font size in pixels' },
          groupByFile: { type: 'boolean', default: false, description: 'Group variants by VCF file' },
          fileSpacing: { type: 'number', min: 0, max: 30, default: 10, description: 'Spacing between files in pixels' },
        },
      },
      actions: {
        description: 'Actions Track Settings',
        settings: {
          height: { type: 'number', min: 60, max: 300, default: 120, description: 'Track height in pixels' },
          actionHeight: {
            type: 'number',
            min: 5,
            max: 30,
            default: 10,
            description: 'Action element height in pixels',
          },
          rowSpacing: { type: 'number', min: 0, max: 10, default: 2, description: 'Row spacing in pixels' },
          topPadding: { type: 'number', min: 0, max: 20, default: 5, description: 'Top padding in pixels' },
          bottomPadding: { type: 'number', min: 0, max: 20, default: 5, description: 'Bottom padding in pixels' },
          fontSize: { type: 'number', min: 8, max: 16, default: 10, description: 'Font size in pixels' },
          fontFamily: { type: 'string', default: 'Arial, sans-serif', description: 'Font family' },
        },
      },
      blast: {
        description: 'BLAST Results Track Settings',
        settings: {
          height: { type: 'number', min: 60, max: 400, default: 120, description: 'Track height in pixels' },
          showRuler: { type: 'boolean', default: false, description: 'Show ruler' },
          resultHeight: { type: 'number', min: 8, max: 30, default: 14, description: 'Hit bar height in pixels' },
          resultSpacing: { type: 'number', min: 4, max: 30, default: 8, description: 'Row gap in pixels' },
          maxRows: { type: 'number', min: 1, max: 20, default: 8, description: 'Maximum stacked rows to render' },
          colorScheme: {
            type: 'string',
            enum: ['score', 'identity', 'evalue', 'strand'],
            default: 'score',
            description: 'Color encoding scheme for BLAST hits',
          },
          sortBy: {
            type: 'string',
            enum: ['score', 'evalue', 'identity', 'position'],
            default: 'score',
            description: 'Sort order for BLAST hits',
          },
          showLabels: { type: 'boolean', default: true, description: 'Show accession and identity labels' },
          showMismatches: { type: 'boolean', default: true, description: 'Highlight mismatch and gap ticks on hits' },
          showLegend: { type: 'boolean', default: true, description: 'Show color scale legend in track toolbar' },
          minIdentity: { type: 'number', min: 0, max: 100, default: 0, description: 'Minimum identity percentage filter' },
          maxEvalue: { type: 'number', min: 0, default: 0, description: 'Maximum E-value filter (0 = unlimited)' },
        },
      },
      sequenceLine: {
        description: 'Single-line Sequence Track Settings',
        settings: {
          fontSize: { type: 'number', min: 10, max: 20, default: 14, description: 'Font size in pixels' },
          fontFamily: { type: 'string', default: 'Courier New, monospace', description: 'Font family' },
          maxHeight: { type: 'number', min: 30, max: 200, default: 50, description: 'Maximum height in pixels' },
          adaptiveHeight: { type: 'boolean', default: true, description: 'Adaptive height based on content' },
          showProteinTranslation: {
            type: 'boolean',
            default: false,
            description: 'Show protein translation sequences',
          },
          proteinTranslationMode: {
            type: 'string',
            enum: ['all_frames', 'cds_only'],
            default: 'all_frames',
            description: 'Translation mode',
          },
          proteinFramesToShow: {
            type: 'array',
            items: { type: 'number', enum: [1, 2, 3] },
            default: [1, 2, 3],
            description: 'Reading frames to display',
          },
          proteinFontSize: { type: 'number', min: 8, max: 16, default: 12, description: 'Protein font size in pixels' },
        },
      },
      wigTracks: {
        description: 'WIG Tracks Settings',
        settings: {
          trackSpacing: {
            type: 'number',
            min: 0,
            max: 20,
            default: 5,
            description: 'Spacing between tracks in pixels',
          },
          defaultTrackHeight: {
            type: 'number',
            min: 20,
            max: 100,
            default: 30,
            description: 'Default track height in pixels',
          },
          trackHeights: { type: 'object', description: 'Individual track heights (trackName -> height)' },
        },
      },
    };

    return {
      success: true,
      schema,
      description: 'Complete schema of available track settings with types, defaults, and validation rules',
      timestamp: new Date().toISOString(),
    };
  }

  static summarizeTrackUpdates(results) {
    const entries = Object.entries(results);
    const errors = entries
      .filter(([, result]) => result?.success !== true)
      .map(
        ([type, result]) =>
          `${type}: ${result?.error?.message || result?.error || result?.message || 'Update not confirmed'}`
      );
    const successful = entries.length - errors.length;
    return {
      success: errors.length === 0,
      executionStatus: errors.length === 0 ? 'success' : successful ? 'partial' : 'failed',
      track_count: entries.length,
      successful_updates: successful,
      failed_updates: errors.length,
      results,
      ...(errors.length ? { errors, error: errors.join('; ') } : {}),
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * Batch set track settings for multiple tracks
   */
  static async batchSetTrackSettings(chat, parameters) {
    const { settings_map } = parameters;

    if (
      !settings_map ||
      typeof settings_map !== 'object' ||
      Array.isArray(settings_map) ||
      !Object.keys(settings_map).length
    ) {
      throw new Error('settings_map parameter must be a non-empty object');
    }

    const results = Object.create(null);

    for (const [trackType, settings] of Object.entries(settings_map)) {
      try {
        const result = await chat.setTrackSettings({
          track_type: trackType,
          settings: settings,
        });
        results[trackType] = result;
      } catch (error) {
        results[trackType] = { success: false, error: error.message };
      }
    }

    return this.summarizeTrackUpdates(results);
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ChatTrackSettings;
} else {
  window.ChatTrackSettings = ChatTrackSettings;
}

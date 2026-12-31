class ReadsTrackRenderer {
  static async createReadsTrack(trackRenderer, chromosome, signal) {
    console.log('🔧 [DEBUG] [createReadsTrack] Entry point called for chromosome:', chromosome);
    // Check if we have multiple BAM files
    const bamFiles = trackRenderer.genomeBrowser.multiFileManager.getBamFiles();
    console.log('🔧 [DEBUG] [createReadsTrack] Found BAM files:', bamFiles.length);

    if (bamFiles.length > 1) {
      // Create multiple reads tracks
      return trackRenderer.createMultipleReadsTracks(chromosome, bamFiles, signal);
    } else if (bamFiles.length === 1) {
      // Create single reads track with file-specific header
      return trackRenderer.createSingleReadsTrack(chromosome, bamFiles[0], signal);
    } else {
      // Fallback to legacy mode
      return trackRenderer.createLegacyReadsTrack(chromosome, signal);
    }
  }

  /**
   * Create legacy reads track content without header (for zoom updates)
   */
  static async createLegacyReadsTrackContent(trackRenderer, chromosome, viewport = null, signal) {
    viewport = viewport || trackRenderer.getCurrentViewport();
    const trackContent = trackRenderer.createTrackContent(trackRenderer.trackConfig.reads.defaultHeight, chromosome);

    // CRITICAL FIX: Get and apply track settings for reads track content updates during zoom
    const rawSettings = trackRenderer.getTrackSettings('reads');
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
      trackRenderer.genomeBrowser.readsManager.rawReadsData ||
      trackRenderer.genomeBrowser.readsManager.isStreaming ||
      trackRenderer.genomeBrowser.readsManager.isBamMode ||
      trackRenderer.genomeBrowser.readsManager.currentFile;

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
      const visibleReads = await trackRenderer.getReadsForViewport(chromosome, viewport, settings, null, signal);
      signal?.throwIfAborted();

      // Update sampling display based on whether sampling was applied
      const isSampled = visibleReads._samplingInfo !== undefined;
      trackRenderer.updateSamplingDisplayBasedOnReadsCount(visibleReads.length, isSampled);

      if (visibleReads.length === 0) {
        const noReadsMsg = trackRenderer.createNoDataMessage(
          'No reads in this region or all filtered out',
          'no-reads-message'
        );
        trackContent.appendChild(noReadsMsg);
      } else {
        // Render the reads using the same logic as the main track
        const readsContainer = trackRenderer.createReadsVisualization(
          visibleReads,
          viewport.start,
          viewport.end,
          settings
        );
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
  static async createLegacyReadsTrack(trackRenderer, chromosome, signal) {
    const { track, trackContent } = trackRenderer.createTrackBase('reads', chromosome);
    const viewport = trackRenderer.getCurrentViewport();

    // Check if ReadsManager has data loaded (either in-memory, streaming, or BAM mode)
    const hasReadsData =
      trackRenderer.genomeBrowser.readsManager.rawReadsData ||
      trackRenderer.genomeBrowser.readsManager.isStreaming ||
      trackRenderer.genomeBrowser.readsManager.isBamMode ||
      trackRenderer.genomeBrowser.readsManager.currentFile;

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
      trackRenderer.restoreHeaderState(track, 'reads');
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
      const rawSettings = trackRenderer.getTrackSettings('reads');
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
      trackRenderer.trackSettings = trackRenderer.trackSettings || {};
      trackRenderer.trackSettings['reads'] = settings;

      console.log(`🎯 [TrackRenderer] === READS TRACK CREATION DEBUG START ===`);
      console.log(`🎯 [TrackRenderer] Creating reads track for region ${chromosome}:${viewport.start}-${viewport.end}`);
      console.log(`🎯 [TrackRenderer] Track settings (with defaults):`, settings);
      console.log(`🔍 [DEBUG] showReference setting: ${settings.showReference}`);

      // Get reads for current region using ReadsManager with settings
      const readsForCoverage = await trackRenderer.getReadsForViewport(
        chromosome,
        viewport,
        {
          ...settings,
          enableSampling: false,
          depthRequested: trackRenderer.isReadsComponentVisible(settings, 'showCoverage', 'readsCoverage'),
        },
        null,
        signal
      );
      signal?.throwIfAborted();
      const visibleReads = trackRenderer.genomeBrowser.readsManager.applySampling(readsForCoverage, settings);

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
      trackRenderer.updateSamplingDisplayBasedOnReadsCount(visibleReads.length, isSampled, track);

      // Check if we have any potential filtering issues
      if (visibleReads.length === 0) {
        console.warn(`⚠️ [TrackRenderer] NO READS TO DISPLAY! Debugging info:`);
        console.warn(`   - Chromosome: ${chromosome}`);
        console.warn(`   - Region: ${viewport.start}-${viewport.end}`);
        console.warn(`   - Settings:`, settings);
        console.warn(`   - ReadsManager mode: ${trackRenderer.genomeBrowser.readsManager.isBamMode ? 'BAM' : 'SAM'}`);
        console.warn(`   - Current file: ${trackRenderer.genomeBrowser.readsManager.currentFile}`);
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
        const showCoverage = trackRenderer.isReadsComponentVisible(settings, 'showCoverage', 'readsCoverage');
        let coverageHeight = 0;
        const isCanvasMode = (settings.renderingMode || 'canvas') === 'canvas';

        if (showCoverage) {
          coverageHeight = parseInt(settings.coverageHeight) || 50;
          trackRenderer.createCoverageVisualization(
            trackContent,
            readsForCoverage,
            viewport,
            coverageHeight,
            settings,
            depth
          );
        }

        let referenceHeight = 0;
        const showReference = trackRenderer.isReadsComponentVisible(settings, 'showReference', 'readsReference');
        if (showReference) {
          referenceHeight = parseInt(settings.referenceHeight) || 25;
          trackRenderer.createReferenceVisualization(trackContent, viewport, referenceHeight, settings);
        }

        // Arrange reads into non-overlapping rows
        const readRows = trackRenderer.arrangeReadsInRows(visibleReads);

        const layout = trackRenderer.computeReadsTrackLayout(readRows, settings, {
          showCoverage,
          coverageHeight,
          showReference,
          referenceHeight,
          isCanvasMode,
          viewport,
          containerWidth: trackRenderer.getReadsTrackRenderableWidth(trackContent),
        });

        if (layout.useScroll) {
          // More rows than fit the configured height - use the scrollable
          // /virtualized view automatically.
          trackRenderer.createScrollableReadsTrack(trackContent, readRows, viewport, layout, settings);
        } else {
          trackContent.style.height = `${layout.trackHeight}px`;

          const renderingMode = settings.renderingMode || 'canvas';

          if (trackRenderer.isReadsComponentVisible(settings, 'showReads', 'readsReads')) {
            if (renderingMode === 'canvas') {
              // Fetch reference sequence if needed for Canvas rendering
              const referenceSequence =
                settings.showReference !== false
                  ? trackRenderer.getReferenceSequence(viewport.start, viewport.end, chromosome)
                  : null;

              // Use Canvas rendering for high performance
              trackRenderer.renderReadsElementsCanvas(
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
              trackRenderer.renderReadsElementsSVG(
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
        const stats = trackRenderer.genomeBrowser.readsManager.getCacheStats();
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

        const statsElement = trackRenderer.createStatsElement(statsText, 'reads-stats');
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
    trackRenderer.restoreHeaderState(track, 'reads');

    return track;
  }

  /**
   * Create multiple reads tracks for multiple BAM files
   */
  static async createMultipleReadsTracks(trackRenderer, chromosome, bamFiles, signal) {
    const tracksContainer = document.createElement('div');
    tracksContainer.className = 'multi-reads-tracks-container';
    // Every file's track must show the same region. Later files are built after
    // awaiting earlier ones, and a live drag can move the view in between.
    const viewport = trackRenderer.getCurrentViewport();

    for (let i = 0; i < bamFiles.length; i++) {
      const bamFile = bamFiles[i];

      if (trackRenderer.genomeBrowser.multiFileManager.getTrackVisibility(bamFile.trackId)) {
        const track = await trackRenderer.createSingleReadsTrack(chromosome, bamFile, signal, viewport);
        signal?.throwIfAborted();
        if (track) {
          tracksContainer.appendChild(track);

          // Add splitter between reads tracks (except after the last one)
          if (i < bamFiles.length - 1) {
            const nextBamFile = bamFiles[i + 1];
            if (trackRenderer.genomeBrowser.multiFileManager.getTrackVisibility(nextBamFile.trackId)) {
              const splitter = trackRenderer.genomeBrowser.createTrackSplitter(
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
  static describeEmptyBamViewport(chromosome, viewport, references = []) {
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
  static async createSingleReadsTrackContent(trackRenderer, chromosome, bamFile, viewport = null, signal) {
    viewport = viewport || trackRenderer.getCurrentViewport();

    // Create track content
    const trackContent = trackRenderer.createTrackContent(trackRenderer.trackConfig.reads.defaultHeight, chromosome);

    // CRITICAL FIX: Get and apply instance-specific track settings for reads track content updates during zoom
    const rawSettings = trackRenderer.getTrackSettings('reads', bamFile.metadata.id);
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

      const reads = await trackRenderer.getReadsForViewport(chromosome, viewport, settings, bamFile, signal);
      signal?.throwIfAborted();
      const depth = await trackRenderer.getBamDepthForViewport(chromosome, viewport, settings, bamFile, signal);
      signal?.throwIfAborted();

      console.log(`📊 [TrackRenderer] BAM query result (content only):`, {
        readsFound: reads.length,
        region: `${chromosome}:${viewport.start}-${viewport.end}`,
        fileName: bamFile.metadata.name,
      });

      // Apply sampling via ReadsManager (consistent with SAM path)
      const sampledReads = trackRenderer.genomeBrowser.readsManager.applySampling(reads, settings);
      const isSampled = sampledReads._samplingInfo !== undefined;
      trackRenderer.updateSamplingDisplayBasedOnReadsCount(sampledReads.length, isSampled);

      if (sampledReads.length === 0 && !depth?.alignedBases.some(count => count > 0)) {
        const diagnosticMessage = trackRenderer.describeEmptyBamViewport(
          chromosome,
          viewport,
          bamFile.reader.references
        );
        const noReadsMsg = trackRenderer.createNoDataMessage(diagnosticMessage, 'no-reads-message');
        trackContent.appendChild(noReadsMsg);
      } else {
        // Use the settings already configured at the method start

        // Apply the corrected settings immediately
        trackRenderer.trackSettings = trackRenderer.trackSettings || {};
        trackRenderer.trackSettings['reads'] = settings;

        // Coverage and reference are fixed DOM bands at the top for both modes
        // (the canvas reads renderer draws only reads).
        const showCoverage = trackRenderer.isReadsComponentVisible(settings, 'showCoverage', 'readsCoverage');
        let coverageHeight = 0;
        const isCanvasMode = (settings.renderingMode || 'canvas') === 'canvas';

        if (showCoverage) {
          coverageHeight = parseInt(settings.coverageHeight) || 50;
          trackRenderer.createCoverageVisualization(trackContent, reads, viewport, coverageHeight, settings, depth);
        }

        let referenceHeight = 0;
        const showReference = trackRenderer.isReadsComponentVisible(settings, 'showReference', 'readsReference');
        if (showReference) {
          referenceHeight = parseInt(settings.referenceHeight) || 25;
          trackRenderer.createReferenceVisualization(trackContent, viewport, referenceHeight, settings);
        }

        // Arrange sampled reads into rows (use sampledReads for display, reads for coverage above)
        const readRows = trackRenderer.arrangeReadsInRows(sampledReads);

        const layout = trackRenderer.computeReadsTrackLayout(readRows, settings, {
          showCoverage,
          coverageHeight,
          showReference,
          referenceHeight,
          isCanvasMode,
          viewport,
          containerWidth: trackRenderer.getReadsTrackRenderableWidth(trackContent),
          defaultTopPadding: 0,
          defaultBottomPadding: 0,
        });

        if (layout.useScroll) {
          // More rows than fit the configured height - use the scrollable
          // /virtualized view automatically.
          trackRenderer.createScrollableReadsTrack(trackContent, readRows, viewport, layout, settings);
        } else {
          trackContent.style.height = `${layout.trackHeight}px`;

          const renderingMode = settings.renderingMode || 'canvas';

          if (trackRenderer.isReadsComponentVisible(settings, 'showReads', 'readsReads')) {
            if (renderingMode === 'canvas') {
              // Fetch reference sequence if needed for Canvas rendering
              const referenceSequence =
                settings.showReference !== false
                  ? trackRenderer.getReferenceSequence(viewport.start, viewport.end, chromosome)
                  : null;

              // Use Canvas rendering for high performance
              trackRenderer.renderReadsElementsCanvas(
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
              trackRenderer.renderReadsElementsSVG(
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
        const statsElement = trackRenderer.createStatsElement(statsText, 'reads-track-stats');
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
  static async createSingleReadsTrack(
    trackRenderer,
    chromosome,
    bamFile,
    signal,
    viewport = trackRenderer.getCurrentViewport()
  ) {
    // CRITICAL FIX: Get and apply track settings for single reads track (instance-specific)
    const rawSettings = trackRenderer.getTrackSettings('reads', bamFile.metadata.id);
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
    const trackHeader = trackRenderer.createTrackHeader(
      bamFile.metadata.name,
      'reads',
      bamFile.metadata.id,
      true // isRenameable
    );
    track.appendChild(trackHeader);

    // Create track content
    const trackContent = trackRenderer.createTrackContent(trackRenderer.trackConfig.reads.defaultHeight, chromosome);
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
      const reads = await trackRenderer.getReadsForViewport(chromosome, viewport, settings, bamFile, signal);
      signal?.throwIfAborted();
      const depth = await trackRenderer.getBamDepthForViewport(chromosome, viewport, settings, bamFile, signal);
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
      const sampledReads = trackRenderer.genomeBrowser.readsManager.applySampling(reads, settings);
      const isSampled = sampledReads._samplingInfo !== undefined;
      trackRenderer.updateSamplingDisplayBasedOnReadsCount(sampledReads.length, isSampled, track);

      if (sampledReads.length === 0 && !depth?.alignedBases.some(count => count > 0)) {
        const diagnosticMessage = trackRenderer.describeEmptyBamViewport(
          chromosome,
          viewport,
          bamFile.reader.references
        );
        const noReadsMsg = trackRenderer.createNoDataMessage(diagnosticMessage, 'no-reads-message');
        trackContent.appendChild(noReadsMsg);
        trackContent.style.height = '80px'; // Default height for empty track
      } else {
        // Use the settings already configured at the method start

        // Apply the corrected settings immediately
        trackRenderer.trackSettings = trackRenderer.trackSettings || {};
        trackRenderer.trackSettings['reads'] = settings;

        // Coverage and reference are fixed DOM bands at the top for both modes
        // (the canvas reads renderer draws only reads).
        const showCoverage = trackRenderer.isReadsComponentVisible(settings, 'showCoverage', 'readsCoverage');
        const isCanvasMode = (settings.renderingMode || 'canvas') === 'canvas';
        let coverageHeight = 0;

        if (showCoverage) {
          coverageHeight = parseInt(settings.coverageHeight) || 50;
          trackRenderer.createCoverageVisualization(trackContent, reads, viewport, coverageHeight, settings, depth);
        }

        const showReference = trackRenderer.isReadsComponentVisible(settings, 'showReference', 'readsReference');
        let referenceHeight = 0;
        if (showReference) {
          referenceHeight = parseInt(settings.referenceHeight) || 25;
          trackRenderer.createReferenceVisualization(trackContent, viewport, referenceHeight, settings);
        }

        // Arrange sampled reads in rows (use sampledReads for display, reads for coverage above)
        const readRows = trackRenderer.arrangeReadsInRows(sampledReads);

        const layout = trackRenderer.computeReadsTrackLayout(readRows, settings, {
          showCoverage,
          coverageHeight,
          showReference,
          referenceHeight,
          isCanvasMode,
          viewport,
          containerWidth: trackRenderer.getReadsTrackRenderableWidth(trackContent),
        });

        if (layout.useScroll) {
          // More rows than fit the configured height - use the scrollable
          // /virtualized view automatically.
          trackRenderer.createScrollableReadsTrack(trackContent, readRows, viewport, layout, settings);
        } else {
          trackContent.style.height = `${layout.trackHeight}px`;

          const renderingMode = settings.renderingMode || 'canvas';

          // Only render reads if toggle is on
          if (trackRenderer.isReadsComponentVisible(settings, 'showReads', 'readsReads')) {
            if (renderingMode === 'canvas') {
              // Fetch reference sequence if needed for Canvas rendering
              const referenceSequence =
                settings.showReference !== false
                  ? trackRenderer.getReferenceSequence(viewport.start, viewport.end, chromosome)
                  : null;

              trackRenderer.renderReadsElementsCanvas(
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
              trackRenderer.renderReadsElementsSVG(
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
        const statsElement = trackRenderer.createStatsElement(statsText, 'reads-track-stats');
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

      const errorMsg = trackRenderer.createNoDataMessage(errorMessage, 'reads-error-message');
      trackContent.appendChild(errorMsg);
    }

    // Restore header state if it was previously hidden
    trackRenderer.restoreHeaderState(track, 'reads');

    return track;
  }

  // Helper to check if two genes overlap with a buffer
  /**
   * Create a toggle button for Reads track components (Coverage, Reference, Reads)
   */
  static createReadsToggleButton(trackRenderer, iconName, labelText, stateKey, fileId = null) {
    const btn = document.createElement('button');
    btn.className = 'track-btn track-reads-toggle-btn';
    btn.innerHTML = `<i class="fas fa-${iconName}"></i>`;
    btn.style.cssText = `padding: 2px 5px; font-size: 11px; border: 1px solid var(--border-color, #ccc); border-radius: 3px; background: var(--bg-primary, white); color: var(--text-primary, #333); cursor: pointer; transition: background 0.2s, color 0.2s;`;

    // Map state keys to renderer options for lookup
    const optionMap = {
      readsCoverage: 'showCoverage',
      readsReference: 'showReference',
      readsReads: 'showReads',
    };
    const optionKey = optionMap[stateKey];
    const currentSettings = trackRenderer.getTrackSettings('reads', fileId);
    const isVisible = trackRenderer.isReadsComponentVisible(currentSettings, optionKey, stateKey);
    trackRenderer.updateReadsToggleButtonAppearance(btn, labelText, stateKey, isVisible);

    // Mark button for easy finding later
    btn.dataset.toggleType = stateKey;

    btn.addEventListener('click', e => {
      e.stopPropagation();

      const newValue = !btn.classList.contains('active');
      trackRenderer.updateReadsToggleButtonAppearance(btn, labelText, stateKey, newValue);

      // Update settings if mapped
      if (optionKey) {
        const trackElement = btn.closest('.reads-track');
        const resolvedFileId = fileId || trackElement?.dataset?.fileId || null;
        const settings = { ...trackRenderer.getTrackSettings('reads', resolvedFileId) };
        settings[optionKey] = newValue;
        settings[stateKey] = newValue;

        if (!resolvedFileId) {
          trackRenderer.elementVisibilityStates[stateKey] = newValue;
        }

        // Persist settings
        if (typeof trackRenderer.saveTrackSettings === 'function') {
          trackRenderer.saveTrackSettings('reads', settings, resolvedFileId);
        }

        trackElement?.querySelectorAll('.reads-canvas-container[data-track-id]').forEach(container => {
          const renderer = trackRenderer.canvasRenderers?.get(container.dataset.trackId);
          if (renderer && typeof renderer.updateOptions === 'function') {
            renderer.updateOptions({
              [optionKey]: newValue,
            });
          }
        });
      }

      // Re-render reads track(s) so coverage/reference bands reflect the toggle (old genomeBrowser.updateCurrentView() never existed → silent no-op).
      const gb = trackRenderer.genomeBrowser;
      if (gb && gb.navigationManager?.updateAlignedReadsTrackOnly) {
        const chr = gb.currentChromosome;
        requestAnimationFrame(() => gb.navigationManager.updateAlignedReadsTrackOnly(chr, gb.currentSequence?.[chr]));
      }
    });

    return btn;
  }
  static isReadsComponentVisible(trackRenderer, settings, optionKey, legacyStateKey = null) {
    if (settings && optionKey && settings[optionKey] !== undefined) {
      return settings[optionKey] !== false;
    }

    if (legacyStateKey && trackRenderer.elementVisibilityStates?.[legacyStateKey] !== undefined) {
      return trackRenderer.elementVisibilityStates[legacyStateKey] !== false;
    }

    return true;
  }
  static updateReadsToggleButtonAppearance(trackRenderer, button, labelText, stateKey, isVisible) {
    button.style.background = isVisible
      ? 'var(--macos-surface-elevated, var(--bg-primary, white))'
      : 'var(--bg-tertiary, #eee)';
    button.style.color = isVisible ? 'var(--text-primary, #333)' : 'var(--text-muted, #aaa)';
    button.classList.toggle('active', isVisible);
    button.setAttribute('aria-pressed', isVisible.toString());

    const hints = {
      readsCoverage: isVisible ? 'Hide the coverage graph' : 'Show the coverage graph',
      readsReference: isVisible ? 'Hide the reference sequence' : 'Show the reference sequence',
      readsReads: isVisible ? 'Hide aligned reads (coverage and reference remain visible)' : 'Show aligned reads',
    };
    trackRenderer.setTrackControlHint(button, hints[stateKey] || `${isVisible ? 'Hide' : 'Show'} ${labelText}`);
  }

  /**
   * Sync header toggle buttons with current settings
   */
  static syncReadsToggleButtons(trackRenderer, settings, fileId = null) {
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

        const isActive = trackRenderer.isReadsComponentVisible(settings, settingKey, toggleType);

        if (!fileId) {
          trackRenderer.elementVisibilityStates[toggleType] = isActive;
        }

        const labels = {
          readsCoverage: 'Coverage',
          readsReference: 'Reference',
          readsReads: 'Reads',
        };
        trackRenderer.updateReadsToggleButtonAppearance(btn, labels[toggleType], toggleType, isActive);
      });
    });

    const targetTracks = Array.from(document.querySelectorAll('.reads-track')).filter(
      track => (track.dataset.fileId || null) === (fileId || null)
    );
    targetTracks.forEach(track => {
      track.querySelectorAll('.reads-canvas-container[data-track-id]').forEach(container => {
        const renderer = trackRenderer.canvasRenderers?.get(container.dataset.trackId);
        renderer?.updateOptions?.(settings);
      });
    });
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ReadsTrackRenderer;
} else {
  window.ReadsTrackRenderer = ReadsTrackRenderer;
}

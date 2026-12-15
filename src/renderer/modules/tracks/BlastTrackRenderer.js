class BlastTrackRenderer {
  /**
   * Create BLAST Results track with SVG rendering
   */
  static createBlastTrack(trackRenderer, chromosome) {
    const { track, trackContent } = trackRenderer.createTrackBase('blast', chromosome);
    const viewport = trackRenderer.getCurrentViewport();

    // Get track settings
    const settings = trackRenderer.getTrackSettings('blast');

    // Detailed (secondary) ruler is now a standalone bar — see createCoordinateRulerBar.

    // Get all BLAST results for the chromosome, not just in the current range
    const allBlastResults = trackRenderer.genomeBrowser.blastManager.getAllBlastResults(chromosome);

    if (!allBlastResults || allBlastResults.length === 0) {
      const noResultsMsg = trackRenderer.createNoDataMessage(
        'No BLAST results available for this chromosome',
        'no-blast-results-message'
      );
      trackContent.appendChild(noResultsMsg);
      trackContent.style.height = `${settings.height}px`;
      return track;
    }

    // Filter results by viewport
    const visibleResults = trackRenderer.filterBlastResultsByViewport(allBlastResults, viewport);
    const outOfViewResults = allBlastResults.filter(
      result => trackRenderer.filterBlastResultsByViewport([result], viewport).length === 0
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
      const noResultsMsg = trackRenderer.createNoDataMessage(
        'No BLAST results in this region',
        'no-blast-results-message'
      );
      visibleContainer.appendChild(noResultsMsg);
    } else {
      // Process and render blast results with settings
      trackRenderer.renderBlastElements(visibleContainer, visibleResults, viewport, settings);
    }

    mainContainer.appendChild(visibleContainer);

    // Handle out-of-view results section
    if (outOfViewResults.length > 0) {
      const outOfViewSection = trackRenderer.createOutOfViewBlastSection(outOfViewResults, viewport, chromosome);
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
    const statsElement = trackRenderer.createStatsElement(statsText, 'blast-track-stats');
    trackContent.appendChild(statsElement);

    // Restore header state if it was previously hidden
    trackRenderer.restoreHeaderState(track, 'blast');

    return track;
  }

  /**
   * Create section for out-of-view BLAST results with navigation options
   */
  static createOutOfViewBlastSection(trackRenderer, outOfViewResults, viewport, chromosome) {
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
      const resultElement = trackRenderer.createOutOfViewBlastItem(result, viewport, chromosome);
      container.appendChild(resultElement);
    });

    return container;
  }

  /**
   * Create individual BLAST result item for out-of-view results
   */
  static createOutOfViewBlastItem(trackRenderer, result, viewport, chromosome) {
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
      trackRenderer.genomeBrowser.currentPosition = { start: newStart, end: newEnd };
      if (trackRenderer.genomeBrowser.currentSequence && trackRenderer.genomeBrowser.currentSequence[chromosome]) {
        trackRenderer.genomeBrowser.displayGenomeView(
          chromosome,
          trackRenderer.genomeBrowser.currentSequence[chromosome]
        );
        if (trackRenderer.genomeBrowser.genomeNavigationBar) {
          trackRenderer.genomeBrowser.genomeNavigationBar.update();
        }
        if (trackRenderer.genomeBrowser.viewManager) {
          trackRenderer.genomeBrowser.viewManager.updateCurrentViewPosition(chromosome, newStart + 1, newEnd, {
            source: 'navigation',
          });
        }
      }
    });

    // Add click event to show result details
    item.addEventListener('click', e => {
      if (e.target !== navButton && !navButton.contains(e.target)) {
        trackRenderer.genomeBrowser.blastManager.showResultDetails(result);
      }
    });

    item.appendChild(info);
    item.appendChild(navButton);

    return item;
  }

  /**
   * Filter BLAST results by viewport
   */
  static filterBlastResultsByViewport(trackRenderer, results, viewport) {
    return results.flatMap(result => {
      const resultStart = result.hitRange.from;
      const resultEnd = result.hitRange.to;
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
   * Render BLAST elements with improved organization
   */
  static renderBlastElements(trackRenderer, trackContent, visibleResults, viewport, settings) {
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
        trackRenderer.genomeBrowser.blastManager.showResultDetails(result);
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
   * Toggle the visibility of the BLAST Results track
   * @param {boolean} visible - Whether to show or hide the track
   */
  static toggleBlastTrack(trackRenderer, visible) {
    // Check if blast results exist
    if (!trackRenderer.genomeBrowser.blastManager || !trackRenderer.genomeBrowser.blastManager.searchResults) {
      trackRenderer.genomeBrowser.updateStatus('No BLAST results to display', 'warning');
      return;
    }

    // Find the blast track element
    const blastTrack = document.querySelector('.blast-track');

    if (visible) {
      if (!blastTrack) {
        // If track doesn't exist, it will be created during the view refresh
        trackRenderer.genomeBrowser.updateStatus('Showing BLAST Results track');
      } else {
        // If track exists but is hidden, show it
        blastTrack.style.display = 'block';
        trackRenderer.genomeBrowser.updateStatus('Showing BLAST Results track');
      }

      // Add blast to visible tracks if not already present
      if (trackRenderer.genomeBrowser.visibleTracks && !trackRenderer.genomeBrowser.visibleTracks.has('blast')) {
        trackRenderer.genomeBrowser.visibleTracks.add('blast');
      }
    } else {
      if (blastTrack) {
        // If track exists, hide it
        blastTrack.style.display = 'none';
        trackRenderer.genomeBrowser.updateStatus('Hiding BLAST Results track');
      }

      // Remove blast from visible tracks
      if (trackRenderer.genomeBrowser.visibleTracks && trackRenderer.genomeBrowser.visibleTracks.has('blast')) {
        trackRenderer.genomeBrowser.visibleTracks.delete('blast');
      }
    }

    // Refresh the current view to reflect changes
    trackRenderer.refreshCurrentView();
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = BlastTrackRenderer;
} else {
  window.BlastTrackRenderer = BlastTrackRenderer;
}

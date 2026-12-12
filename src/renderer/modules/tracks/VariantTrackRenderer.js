class VariantTrackRenderer {
  static createVariantTrack(trackRenderer, chromosome) {
    // Check if we have multiple VCF files
    const vcfFiles = trackRenderer.genomeBrowser.multiFileManager.getVcfFiles();

    if (vcfFiles.length > 1) {
      // Create multiple variant tracks
      return trackRenderer.createMultipleVariantTracks(chromosome, vcfFiles);
    } else if (vcfFiles.length === 1) {
      // Create single variant track with file-specific header
      return trackRenderer.createSingleVariantTrack(chromosome, vcfFiles[0]);
    } else {
      // Fallback to legacy mode
      return trackRenderer.createLegacyVariantTrack(chromosome);
    }
  }
  static createLegacyVariantTrack(trackRenderer, chromosome) {
    const { track, trackContent } = trackRenderer.createTrackBase('variants', chromosome);
    const viewport = trackRenderer.getCurrentViewport();

    // Get variant track settings
    const settings = trackRenderer.getTrackSettings('variants');

    // Check if we have any variant data at all
    if (
      !trackRenderer.genomeBrowser.currentVariants ||
      Object.keys(trackRenderer.genomeBrowser.currentVariants).length === 0
    ) {
      const noDataMsg = trackRenderer.createNoDataMessage(
        'No VCF file loaded. Load a VCF file to see variants.',
        'no-variants-message'
      );
      trackContent.appendChild(noDataMsg);
      return track;
    }

    // Get and filter variants
    const variants = trackRenderer.genomeBrowser.currentVariants[chromosome] || [];
    const visibleVariants = trackRenderer.filterFeaturesByViewport(variants, viewport);

    console.log(`Displaying ${visibleVariants.length} variants in region ${viewport.start}-${viewport.end}`);

    if (visibleVariants.length === 0) {
      const noVariantsMsg = trackRenderer.createNoDataMessage('No variants in this region', 'no-variants-message');
      trackContent.appendChild(noVariantsMsg);
    } else {
      trackRenderer.renderVariantElements(trackContent, visibleVariants, viewport, settings);
    }

    // Restore header state if it was previously hidden
    trackRenderer.restoreHeaderState(track, 'variants');

    return track;
  }

  /**
   * Render variant elements
   */
  static renderVariantElements(trackRenderer, trackContent, visibleVariants, viewport, settings = {}) {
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
    filteredVariants = trackRenderer.assignVariantRowIndices(filteredVariants, viewport);

    filteredVariants.forEach((variant, index) => {
      const variantElement = trackRenderer.createVariantElement(variant, viewport, settings);
      trackContent.appendChild(variantElement);
    });
  }

  /**
   * Assign row indices to variants for vertical stacking
   */
  static assignVariantRowIndices(variants, viewport) {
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
  static createVariantElement(trackRenderer, variant, viewport, settings = {}) {
    const variantElement = document.createElement('div');
    variantElement.className = 'variant-element';

    // Calculate position and dimensions
    const variantStart = Math.max(variant.start, viewport.start);
    const variantEnd = Math.min(variant.end, viewport.end);
    const left = ((variantStart - viewport.start) / (viewport.end - viewport.start)) * 100;
    const width = Math.max(((variantEnd - variantStart) / (viewport.end - viewport.start)) * 100, 0.2);

    // Get variant color based on settings
    const variantColor = trackRenderer.getVariantColor(variant, settings);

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
    trackRenderer.addVariantInteraction(variantElement, variant);

    return variantElement;
  }

  /**
   * Get variant color based on settings
   */
  static getVariantColor(trackRenderer, variant, settings = {}) {
    const colorMode = settings.colorMode || 'type';

    switch (colorMode) {
      case 'type':
        return trackRenderer.getVariantColorByType(variant, settings);
      case 'impact':
        return trackRenderer.getVariantColorByImpact(variant, settings);
      case 'quality':
        return trackRenderer.getVariantColorByQuality(variant, settings);
      case 'custom':
        return settings.customColor || '#e74c3c';
      default:
        return '#e74c3c';
    }
  }

  /**
   * Get variant color by type (SNP/INDEL/SV)
   */
  static getVariantColorByType(trackRenderer, variant, settings = {}) {
    const type = trackRenderer.classifyVariantType(variant);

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
  static getVariantColorByImpact(variant, settings = {}) {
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
  static getVariantColorByQuality(variant, settings = {}) {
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
  static classifyVariantType(variant) {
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
  static addVariantInteraction(trackRenderer, variantElement, variant) {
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
        trackRenderer.showVariantAnalysisLoading();

        // Initialize variant analyzer if not already done
        if (!trackRenderer.variantAnalyzer) {
          trackRenderer.variantAnalyzer = new VariantAnalyzer(trackRenderer.genomeBrowser);
        }

        // Perform comprehensive analysis
        const analysis = await trackRenderer.variantAnalyzer.analyzeVariant(variant);

        // Display results in sidebar
        trackRenderer.displayVariantAnalysis(analysis);
      } catch (error) {
        console.error('Error analyzing variant:', error);
        trackRenderer.showVariantAnalysisError(error.message);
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
  static showVariantAnalysisLoading(trackRenderer) {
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
    trackRenderer.genomeBrowser.showVariantDetailsPanel();
  }

  /**
   * Display comprehensive variant analysis results
   */
  static displayVariantAnalysis(trackRenderer, analysis) {
    const variantContent = document.getElementById('variantDetailsContent');

    if (!variantContent) {
      console.error('Variant details content area not found');
      return;
    }

    // Generate detailed HTML report
    const reportHTML = trackRenderer.variantAnalyzer.generateVariantReport(analysis);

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
                        ${trackRenderer.genomeBrowser.escapeHtml(String(analysis.impact.severity))} impact
                    </span>
                </div>
            </div>
        `;

    variantContent.innerHTML = summaryHTML + reportHTML;

    // Scroll to top of analysis
    variantContent.scrollTop = 0;

    // Show variant details panel and scroll sidebar to it
    trackRenderer.genomeBrowser.showVariantDetailsPanel();

    console.log('Variant analysis displayed:', analysis);
  }

  /**
   * Show error message for variant analysis
   */
  static showVariantAnalysisError(errorMessage) {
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
  static createMultipleVariantTracks(trackRenderer, chromosome, vcfFiles) {
    const tracksContainer = document.createElement('div');
    tracksContainer.className = 'multi-variant-tracks-container';

    for (let i = 0; i < vcfFiles.length; i++) {
      const vcfFile = vcfFiles[i];

      if (trackRenderer.genomeBrowser.multiFileManager.getTrackVisibility(vcfFile.trackId)) {
        const track = trackRenderer.createSingleVariantTrack(chromosome, vcfFile);
        if (track) {
          tracksContainer.appendChild(track);

          // Add splitter between variant tracks (except after the last one)
          if (i < vcfFiles.length - 1) {
            const nextVcfFile = vcfFiles[i + 1];
            if (trackRenderer.genomeBrowser.multiFileManager.getTrackVisibility(nextVcfFile.trackId)) {
              const splitter = trackRenderer.genomeBrowser.createTrackSplitter(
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
  static createSingleVariantTrack(trackRenderer, chromosome, vcfFile) {
    const viewport = trackRenderer.getCurrentViewport();

    // Get instance-specific variant track settings
    const settings = trackRenderer.getTrackSettings('variants', vcfFile.metadata.id);

    // Create track base
    const track = document.createElement('div');
    track.className = 'variant-track';
    track.dataset.fileId = vcfFile.metadata.id;

    // Create file-specific header with rename capability
    const trackHeader = trackRenderer.createTrackHeader(
      vcfFile.metadata.name,
      'variants',
      vcfFile.metadata.id,
      true // isRenameable
    );
    track.appendChild(trackHeader);

    // Create track content
    const trackContent = trackRenderer.createTrackContent(settings.height || 80, chromosome);
    track.appendChild(trackContent);

    try {
      // Get variants for this specific file
      const variants = vcfFile.data[chromosome] || [];
      const visibleVariants = trackRenderer.filterFeaturesByViewport(variants, viewport);

      console.log(
        `Displaying ${visibleVariants.length} variants from ${vcfFile.metadata.name} in region ${viewport.start}-${viewport.end}`
      );

      if (visibleVariants.length === 0) {
        const noVariantsMsg = trackRenderer.createNoDataMessage(
          `No variants found in this region for ${vcfFile.metadata.name}`,
          'no-variants-message'
        );
        trackContent.appendChild(noVariantsMsg);
      } else {
        trackRenderer.renderVariantElements(trackContent, visibleVariants, viewport, settings);

        // Add file-specific statistics
        const statsText = `${vcfFile.metadata.name}: ${visibleVariants.length} variants`;
        const statsElement = trackRenderer.createStatsElement(statsText, 'variant-track-stats');
        trackContent.appendChild(statsElement);
      }
    } catch (error) {
      console.error(`Error loading variants for ${vcfFile.metadata.name}:`, error);
      const errorMsg = trackRenderer.createNoDataMessage(
        `Error loading variants: ${error.message}`,
        'variant-error-message'
      );
      trackContent.appendChild(errorMsg);
    }

    // Restore header state if it was previously hidden
    trackRenderer.restoreHeaderState(track, 'variants');

    return track;
  }

  /**
   * Create variant track content without header (for zoom updates)
   */
  static createVariantTrackContent(trackRenderer, chromosome, vcfFile, viewport = null) {
    viewport = viewport || trackRenderer.getCurrentViewport();

    // Get instance-specific variant track settings
    const settings = trackRenderer.getTrackSettings('variants', vcfFile.metadata.id);

    const trackContent = trackRenderer.createTrackContent(settings.height || 80, chromosome);

    try {
      // Get variants for this specific file
      const variants = vcfFile.data[chromosome] || [];
      const visibleVariants = trackRenderer.filterFeaturesByViewport(variants, viewport);

      console.log(
        `[createVariantTrackContent] Displaying ${visibleVariants.length} variants from ${vcfFile.metadata.name} in region ${viewport.start}-${viewport.end}`
      );

      if (visibleVariants.length === 0) {
        const noVariantsMsg = trackRenderer.createNoDataMessage(
          `No variants found in this region for ${vcfFile.metadata.name}`,
          'no-variants-message'
        );
        trackContent.appendChild(noVariantsMsg);
      } else {
        trackRenderer.renderVariantElements(trackContent, visibleVariants, viewport, settings);

        // Add file-specific statistics
        const statsText = `${vcfFile.metadata.name}: ${visibleVariants.length} variants`;
        const statsElement = trackRenderer.createStatsElement(statsText, 'variant-track-stats');
        trackContent.appendChild(statsElement);
      }
    } catch (error) {
      console.error(`Error loading variants for ${vcfFile.metadata.name}:`, error);
      const errorMsg = trackRenderer.createNoDataMessage(
        `Error loading variants: ${error.message}`,
        'variant-error-message'
      );
      trackContent.appendChild(errorMsg);
    }

    return trackContent;
  }

  /**
   * Create legacy variant track content without header (for zoom updates)
   */
  static createLegacyVariantTrackContent(trackRenderer, chromosome, viewport = null) {
    viewport = viewport || trackRenderer.getCurrentViewport();

    // Get variant track settings
    const settings = trackRenderer.getTrackSettings('variants');

    const trackContent = trackRenderer.createTrackContent(settings.height || 80, chromosome);

    // Check if we have any variant data at all
    if (
      !trackRenderer.genomeBrowser.currentVariants ||
      Object.keys(trackRenderer.genomeBrowser.currentVariants).length === 0
    ) {
      const noDataMsg = trackRenderer.createNoDataMessage(
        'No VCF file loaded. Load a VCF file to see variants.',
        'no-variants-message'
      );
      trackContent.appendChild(noDataMsg);
      return trackContent;
    }

    // Get and filter variants
    const variants = trackRenderer.genomeBrowser.currentVariants[chromosome] || [];
    const visibleVariants = trackRenderer.filterFeaturesByViewport(variants, viewport);

    console.log(
      `[createLegacyVariantTrackContent] Displaying ${visibleVariants.length} variants in region ${viewport.start}-${viewport.end}`
    );

    if (visibleVariants.length === 0) {
      const noVariantsMsg = trackRenderer.createNoDataMessage('No variants in this region', 'no-variants-message');
      trackContent.appendChild(noVariantsMsg);
    } else {
      trackRenderer.renderVariantElements(trackContent, visibleVariants, viewport, settings);

      // Add statistics
      const statsText = `${visibleVariants.length} variants`;
      const statsElement = trackRenderer.createStatsElement(statsText, 'variant-track-stats');
      trackContent.appendChild(statsElement);
    }

    return trackContent;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = VariantTrackRenderer;
} else {
  window.VariantTrackRenderer = VariantTrackRenderer;
}

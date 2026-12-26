class ChatSelectionService {
  /**
   * Get detailed information about the currently selected gene
   * @returns {Object} Selected gene information or null if no gene selected
   */
  static getSelectedGene(chat) {
    if (!chat.app) {
      throw new Error('Genome browser not initialized');
    }

    if (!chat.app.selectedGene) {
      return {
        selected: false,
        message: 'No gene currently selected. Click on a gene in the genome view to select it.',
      };
    }

    const gene = chat.app.selectedGene.gene;
    const operonInfo = chat.app.selectedGene.operonInfo;

    return {
      selected: true,
      geneName: gene.qualifiers?.gene || 'Unknown',
      locusTag: gene.qualifiers?.locus_tag || 'Unknown',
      product: gene.qualifiers?.product || 'Unknown',
      chromosome: chat.app.currentChromosome,
      start: gene.start,
      end: gene.end,
      length: gene.end - gene.start + 1,
      strand: gene.strand === -1 ? '-' : '+',
      type: gene.type || 'Unknown',

      // Additional gene attributes
      qualifiers: gene.qualifiers || {},

      // Operon information if available
      operonInfo: operonInfo
        ? {
            operonName: operonInfo.name,
            operonStart: operonInfo.start,
            operonEnd: operonInfo.end,
            operonStrand: operonInfo.strand === -1 ? '-' : '+',
            geneCount: operonInfo.genes?.length || 0,
            genePosition:
              operonInfo.genes?.findIndex(g => g.start === gene.start && g.end === gene.end) + 1 || 'Unknown',
          }
        : null,
    };
  }

  /**
   * Get detailed information about the current viewing region
   * @returns {Object} Current region details with features and statistics
   */
  static async getCurrentRegionDetails(chat) {
    if (!chat.app) {
      throw new Error('Genome browser not initialized');
    }

    if (!chat.app.currentChromosome || !chat.app.currentPosition) {
      return {
        hasRegion: false,
        message: 'No region currently selected. Navigate to a genomic position first.',
      };
    }

    const chromosome = chat.app.currentChromosome;
    const start = chat.app.currentPosition.start;
    const end = chat.app.currentPosition.end;
    const length = end - start + 1;

    // Get sequence for the region if available
    let sequence = null;
    let gcContent = null;
    if (chat.app.currentSequence && chat.app.currentSequence[chromosome]) {
      sequence = chat.app.currentSequence[chromosome].substring(start - 1, end);
      const gcCount = (sequence.match(/[GC]/gi) || []).length;
      gcContent = ((gcCount / sequence.length) * 100).toFixed(2);
    }

    // Get features in the region
    let featuresInRegion = [];
    if (chat.app.currentAnnotations && chat.app.currentAnnotations[chromosome]) {
      featuresInRegion = chat.app.currentAnnotations[chromosome]
        .filter(feature => feature.start <= end && feature.end >= start)
        .map(feature => ({
          type: feature.type,
          name: feature.qualifiers?.gene || feature.qualifiers?.locus_tag || 'Unknown',
          product: feature.qualifiers?.product || 'Unknown',
          start: feature.start,
          end: feature.end,
          strand: feature.strand === -1 ? '-' : '+',
          length: feature.end - feature.start + 1,
        }));
    }

    // Get user-defined features in the region
    let userFeaturesInRegion = [];
    if (chat.app.userDefinedFeatures && chat.app.userDefinedFeatures[chromosome]) {
      userFeaturesInRegion = Object.values(chat.app.userDefinedFeatures[chromosome])
        .filter(feature => feature.start <= end && feature.end >= start)
        .map(feature => ({
          type: feature.type,
          name: feature.name,
          description: feature.description || '',
          start: feature.start,
          end: feature.end,
          strand: feature.strand === -1 ? '-' : '+',
          length: feature.end - feature.start + 1,
        }));
    }

    return {
      hasRegion: true,
      chromosome: chromosome,
      start: start,
      end: end,
      length: length,
      centerPosition: Math.floor((start + end) / 2),

      // Sequence information
      hasSequence: !!sequence,
      gcContent: gcContent,
      sequencePreview: sequence ? sequence.substring(0, 100) + (sequence.length > 100 ? '...' : '') : null,

      // Features information
      featuresCount: featuresInRegion.length,
      features: featuresInRegion,
      userFeaturesCount: userFeaturesInRegion.length,
      userFeatures: userFeaturesInRegion,

      // Statistics
      statistics: {
        totalFeatures: featuresInRegion.length + userFeaturesInRegion.length,
        geneCount: featuresInRegion.filter(f => f.type === 'gene' || f.type === 'CDS').length,
        rnaCount: featuresInRegion.filter(f => f.type.includes('RNA')).length,
      },
    };
  }

  /**
   * Get information about user's sequence selection
   * @returns {Object} Sequence selection details
   */
  static getSequenceSelection(chat) {
    return chat.services.analysis.getSequenceSelection();
  }
  static async zoomToGene(chat, params) {
    const { geneName, chromosome, padding = 1000 } = params;
    if (!chat.app?.currentAnnotations) {
      return { success: false, error: 'No annotations loaded' };
    }
    if (typeof geneName !== 'string' || !geneName.trim()) {
      return { success: false, error: 'Gene name or locus tag is required' };
    }
    const identifier = geneName.trim();
    const preferredChromosome = chromosome || chat.app.currentChromosome;
    const chromosomes = chromosome
      ? [chromosome]
      : [...new Set([preferredChromosome, ...Object.keys(chat.app.currentAnnotations)].filter(Boolean))];
    let target;
    for (const candidate of chromosomes) {
      const details = await chat.getGeneDetails(
        { geneName: identifier, chromosome: candidate },
        { exactIdentifier: true }
      );
      if (details.found) {
        target = details;
        break;
      }
    }
    if (!target && preferredChromosome) {
      // Preserve partial matching on the selected or explicitly requested chromosome.
      target = await chat.getGeneDetails({ geneName: identifier, chromosome: preferredChromosome });
    }
    if (!target?.found) {
      return { success: false, error: `Gene "${geneName}" not found` };
    }

    const gene = target.genes[0];
    const navigation = await chat.navigateToPosition({
      chromosome: target.chromosome,
      start: Math.max(1, gene.start - padding),
      end: gene.end + padding,
    });
    if (!navigation.success) return navigation;
    const viewingRegion = { chromosome: navigation.chromosome, start: navigation.start, end: navigation.end };

    return {
      success: true,
      geneName,
      gene,
      zoomedRegion: `${viewingRegion.start}-${viewingRegion.end}`,
      viewingRegion,
      padding,
      message: `Zoomed to gene ${gene.name} with ${padding}bp padding`,
    };
  }

  /**
   * Select a gene by name or locus tag, highlighting it in the genome view
   */
  static async selectGene(chat, params) {
    const { geneName, chromosome } = params;

    if (!chat.app) {
      throw new Error('Genome browser not initialized');
    }

    if (!geneName) {
      throw new Error('Gene name is required');
    }

    const loadedSequences = chat.app?.currentSequence ? Object.keys(chat.app.currentSequence) : [];
    const loadedAnnotationChrs = chat.app?.currentAnnotations
      ? Object.keys(chat.app.currentAnnotations).filter(chr => Array.isArray(chat.app.currentAnnotations[chr]) && chat.app.currentAnnotations[chr].length > 0)
      : [];
    if (loadedSequences.length === 0 && loadedAnnotationChrs.length === 0) {
      throw new Error(
        `No genome or annotations are loaded in the current tab; cannot select gene "${geneName}". Load a genome file or target a loaded genome tab by windowId.`
      );
    }
    if (loadedAnnotationChrs.length === 0) {
      throw new Error(
        `No annotations are loaded in the current tab; cannot select gene "${geneName}". Load an annotation file (GFF/GBK) or target an annotated genome tab.`
      );
    }

    // Find the gene across all chromosomes (multi-chromosome support)
    let searchResults = [];
    let foundChromosome = null;

    if (chat.app.currentAnnotations) {
      // If a specific chromosome is requested, search only that one
      if (chromosome && chat.app.currentAnnotations[chromosome]) {
        foundChromosome = chromosome;
        searchResults = chat._searchGeneInChromosome(geneName, chromosome);
      } else {
        // Search across all chromosomes
        const allChromosomes = Object.keys(chat.app.currentAnnotations);
        for (const chr of allChromosomes) {
          const chrResults = chat._searchGeneInChromosome(geneName, chr);
          // Tag each result with its chromosome
          chrResults.forEach(r => {
            r.chromosome = chr;
          });
          searchResults = searchResults.concat(chrResults);
        }
        // Sort by relevance across all chromosomes
        searchResults.sort((a, b) => {
          if (b.relevanceScore !== a.relevanceScore) {
            return b.relevanceScore - a.relevanceScore;
          }
          return a.position - b.position;
        });
        searchResults = searchResults.slice(0, 20);
      }
    }

    if (searchResults.length === 0) {
      throw new Error(`Gene "${geneName}" not found. Try using find_gene_by_name to find the correct identifier.`);
    }

    // Use the best match
    const bestMatch = searchResults[0];
    const targetChromosome = bestMatch.chromosome || foundChromosome || chat.app.currentChromosome;

    // Get the full annotation object for the gene (search results use a slim 'annotation' field)
    const geneAnnotation = bestMatch.annotation;
    if (!geneAnnotation || geneAnnotation.start === undefined) {
      throw new Error(
        `Gene "${geneName}" found but annotation data is incomplete. Try using find_gene_by_name instead.`
      );
    }

    // If the gene is on a different chromosome, switch to it
    if (targetChromosome && targetChromosome !== chat.app.currentChromosome) {
      const chromosomeSelect = document.getElementById('chromosomeSelect');
      if (chromosomeSelect) {
        chromosomeSelect.value = targetChromosome;
        // Trigger the change event to actually switch the chromosome
        const event = new Event('change', { bubbles: true });
        chromosomeSelect.dispatchEvent(event);
        // Wait for the chromosome switch to complete
        await new Promise(resolve => setTimeout(resolve, 300));
      }
    }

    // Resolve the richest annotation object for this gene.
    // _searchGeneInChromosome stores direct references, so geneAnnotation may already
    // be the full object. However, it might be a 'gene' type feature with minimal
    // qualifiers (gene, locus_tag only). In GenBank files, the corresponding CDS
    // feature carries much richer data (product, translation, note, db_xref, etc.).
    // We always prefer CDS > mRNA > gene to match mouse-click sidebar behavior.
    let fullGene = geneAnnotation;
    if (chat.app.currentAnnotations && chat.app.currentAnnotations[targetChromosome]) {
      const targetName = geneAnnotation.qualifiers?.gene || geneAnnotation.qualifiers?.locus_tag;

      if (targetName) {
        // Find ALL annotations sharing this gene name/locus_tag at the same locus
        const candidates = chat.app.currentAnnotations[targetChromosome].filter(a => {
          if (!a.qualifiers) return false;
          const aGene = chat.app.getQualifierValue(a.qualifiers, 'gene');
          const aLocus = chat.app.getQualifierValue(a.qualifiers, 'locus_tag');
          return (aGene && aGene === targetName) || (aLocus && aLocus === targetName);
        });

        if (candidates.length > 0) {
          // Prefer CDS (richest qualifiers) > mRNA > others > gene (minimal qualifiers)
          const typePriority = type => {
            switch ((type || '').toUpperCase()) {
              case 'CDS':
                return 3;
              case 'MRNA':
                return 2;
              case 'GENE':
                return 0;
              default:
                return 1;
            }
          };
          candidates.sort((a, b) => {
            const typeDiff = typePriority(b.type) - typePriority(a.type);
            if (typeDiff !== 0) return typeDiff;
            // Among same type, prefer the one with more qualifiers
            return Object.keys(b.qualifiers || {}).length - Object.keys(a.qualifiers || {}).length;
          });
          fullGene = candidates[0];
        }
      } else {
        // No gene name available — fall back to exact position match
        const posMatch = chat.app.currentAnnotations[targetChromosome].find(
          a =>
            a.start === geneAnnotation.start &&
            a.end === geneAnnotation.end &&
            a.type === geneAnnotation.type &&
            a.strand === geneAnnotation.strand
        );
        if (posMatch) fullGene = posMatch;
      }
    }

    // Navigate to the gene if it's not in the current view
    const currentStart = chat.app.currentPosition?.start || 0;
    const currentEnd = chat.app.currentPosition?.end || 0;
    const needNavigation = fullGene.end < currentStart || fullGene.start > currentEnd;
    if (needNavigation) {
      // Gene is outside current view, navigate to it
      const padding = Math.max(500, Math.floor((fullGene.end - fullGene.start) * 0.2));
      await chat.navigateToPosition({
        chromosome: targetChromosome,
        start: Math.max(0, fullGene.start - padding),
        end: fullGene.end + padding,
      });

      // Wait for the genome view to finish rendering after navigation
      // This ensures DOM elements for the gene are available before highlighting
      await new Promise(resolve => setTimeout(resolve, 400));
    }

    // Use the same function as user click: TrackRenderer.showGeneDetails()
    // This ensures 100% consistent behavior with mouse-click selection
    const operonInfo = bestMatch.operonInfo || null;
    if (chat.app.trackRenderer && typeof chat.app.trackRenderer.showGeneDetails === 'function') {
      chat.app.trackRenderer.showGeneDetails(fullGene, operonInfo);
    } else {
      // Fallback: call the individual methods directly
      if (typeof chat.app.selectGene === 'function') {
        chat.app.selectGene(fullGene, operonInfo);
      } else {
        chat.app.selectedGene = { gene: fullGene, operonInfo };
      }
      try {
        chat.app.showGeneDetailsPanel?.();
      } catch (e) {
        console.warn('Could not show gene details panel:', e.message);
      }
      try {
        chat.app.populateGeneDetails?.(fullGene, operonInfo);
      } catch (e) {
        console.warn('Could not populate gene details:', e.message);
      }
      try {
        chat.app.highlightGeneSequence?.(fullGene);
      } catch (e) {
        console.warn('Could not highlight gene sequence:', e.message);
      }
    }

    // If navigation occurred, re-apply gene highlighting after render
    // (highlightSelectedGene may have missed DOM elements during navigation render)
    if (needNavigation && typeof chat.app.highlightSelectedGene === 'function') {
      setTimeout(() => {
        try {
          chat.app.highlightSelectedGene(fullGene);
        } catch (e) {
          console.warn('Could not re-highlight gene after navigation:', e.message);
        }
      }, 600);
    }

    return {
      success: true,
      message: `Selected gene: ${fullGene.qualifiers?.gene || fullGene.qualifiers?.locus_tag || fullGene.type}`,
      gene_info: {
        name: fullGene.qualifiers?.gene || 'Unknown',
        locusTag: fullGene.qualifiers?.locus_tag || 'Unknown',
        product: fullGene.qualifiers?.product || 'Unknown',
        start: fullGene.start,
        end: fullGene.end,
        length: fullGene.end - fullGene.start + 1,
        strand: fullGene.strand === -1 ? '-' : '+',
        type: fullGene.type || 'Unknown',
        chromosome: targetChromosome,
      },
    };
  }

  /**
   * Search for a gene in a specific chromosome (helper for multi-chromosome support)
   */
  static _searchGeneInChromosome(chat, geneName, chromosome) {
    if (!chat.app.currentAnnotations[chromosome]) {
      return [];
    }

    document.getElementById('chromosomeSelect')?.value;
    const annotations = chat.app.currentAnnotations[chromosome];
    const searchTerm = geneName.toLowerCase();
    const results = [];

    annotations.forEach(annotation => {
      if (!annotation.qualifiers) return;

      const geneNameValue = chat.app.getQualifierValue(annotation.qualifiers, 'gene') || '';
      const locusTag = chat.app.getQualifierValue(annotation.qualifiers, 'locus_tag') || '';
      const product = chat.app.getQualifierValue(annotation.qualifiers, 'product') || '';

      let relevanceScore;
      try {
        relevanceScore = chat.calculateGeneRelevanceScore(searchTerm, geneNameValue, locusTag, product);
      } catch (error) {
        return;
      }

      if (relevanceScore && relevanceScore.score > 0) {
        results.push({
          type: 'gene',
          position: annotation.start,
          end: annotation.end,
          name: geneNameValue || locusTag || annotation.type,
          details: `${annotation.type}: ${product || 'No description'}`,
          // Reference the full annotation object directly (not a slim copy)
          // so that all qualifiers (translation, codon_start, etc.) are preserved
          annotation: annotation,
          relevanceScore: relevanceScore.score,
          matchType: relevanceScore.matchType,
          matchedField: relevanceScore.matchedField,
          chromosome: chromosome,
        });
      }
    });

    // Prioritize CDS > mRNA > gene > other feature types when relevance scores tie.
    // This ensures the richly-annotated CDS feature is selected rather than the
    // minimal 'gene' feature that only carries gene name and locus_tag qualifiers.
    const featureTypePriority = type => {
      switch ((type || '').toUpperCase()) {
        case 'CDS':
          return 3;
        case 'MRNA':
          return 2;
        case 'GENE':
          return 1;
        default:
          return 0;
      }
    };

    results.sort((a, b) => {
      if (b.relevanceScore !== a.relevanceScore) {
        return b.relevanceScore - a.relevanceScore;
      }
      // Same relevance: prefer feature types with richer annotation data
      const typeDiff = featureTypePriority(b.annotation?.type) - featureTypePriority(a.annotation?.type);
      if (typeDiff !== 0) return typeDiff;
      return a.position - b.position;
    });

    return results.slice(0, 20);
  }

  /**
   * Select a sequence region by genomic coordinates
   */
  static async selectSequenceRegion(chat, params) {
    const { start, end, chromosome } = params;

    if (!chat.app) {
      throw new Error('Genome browser not initialized');
    }

    if (start === undefined || end === undefined) {
      throw new Error('Start and end positions are required');
    }

    const regionStart = parseInt(start);
    const regionEnd = parseInt(end);

    if (isNaN(regionStart) || isNaN(regionEnd)) {
      throw new Error('Start and end positions must be valid numbers');
    }

    if (regionStart > regionEnd) {
      throw new Error(`Invalid region: start (${regionStart}) cannot be greater than end (${regionEnd})`);
    }

    // Determine the chromosome
    const targetChromosome = chromosome || chat.app.currentChromosome;
    if (!targetChromosome) {
      throw new Error('No chromosome specified and no current chromosome available');
    }

    // Validate chromosome exists
    if (chat.app.currentSequence && !chat.app.currentSequence[targetChromosome]) {
      throw new Error(`Chromosome "${targetChromosome}" not found in loaded genome`);
    }

    // Validate positions are within sequence range
    if (chat.app.currentSequence && chat.app.currentSequence[targetChromosome]) {
      const seqLength = chat.app.currentSequence[targetChromosome].length;
      if (regionStart < 1 || regionEnd > seqLength) {
        console.warn(`Region ${regionStart}-${regionEnd} extends beyond sequence length (${seqLength}), clamping`);
      }
    }

    // Clear existing sequence selection
    if (typeof chat.app.clearSequenceSelection === 'function') {
      chat.app.clearSequenceSelection();
    }

    // Set the sequence selection in both manual and shared selection slots so
    // PlasmidView, Sequence Track, ActionManager, and ChatBox stay in sync.
    const selectionLength = regionEnd - regionStart + 1;
    const selection = {
      chromosome: targetChromosome,
      start: regionStart,
      end: regionEnd,
      active: true,
      coordinateSystem: 'one-based-inclusive',
      source: 'tool', // Mark that this selection came from a tool call
      length: selectionLength,
      wrapsOrigin: false,
      segments: [{ start: regionStart, end: regionEnd }],
      geneName: `Region ${regionStart}-${regionEnd}`,
    };
    chat.app.currentSequenceSelection = selection;
    chat.app.sequenceSelection = { ...selection };

    // Sync visual overlays in Plasmid View, Sequence Track, and Copy button state.
    chat.app.plasmidView?.updateSelectionOverlay?.();
    chat.app.sequenceUtils?.restoreSequenceHighlight?.();
    chat.app.updateCopyButtonState?.();

    // Repaint the sequence selection overlay. The legacy this.app.highlightSequenceRegion
    // hook was never implemented (silent no-op); use the HighlightManager render pass,
    // which redraws any persistent highlights over the current view.
    if (chat.app.highlightManager && typeof chat.app.highlightManager.renderHighlights === 'function') {
      try {
        chat.app.highlightManager.renderHighlights();
      } catch (e) {
        console.warn('Could not repaint highlights:', e.message);
      }
    }

    // Update status
    const statusMessage = `🔵 Region Selected: ${regionStart.toLocaleString()}-${regionEnd.toLocaleString()} (${selectionLength.toLocaleString()} bp) on ${targetChromosome}`;

    if (typeof chat.app.updateStatus === 'function') {
      chat.app.updateStatus(statusMessage, {
        highlight: true,
        color: '#3b82f6',
        duration: 3000,
        restore: true,
      });
    }

    if (typeof chat.app.showNotification === 'function') {
      chat.app.showNotification(statusMessage, 'info');
    }

    return {
      success: true,
      message: `Selected region: ${regionStart}-${regionEnd} on ${targetChromosome}`,
      region: {
        chromosome: targetChromosome,
        start: regionStart,
        end: regionEnd,
        length: selectionLength,
      },
    };
  }

  /**
   * Add a persistent positional highlight (a colored box over a genomic range).
   * Supports multiple and overlapping highlights. Coordinates are 1-based inclusive.
   */
  static highlightRegion(chat, params = {}) {
    if (!chat.app || !chat.app.highlightManager) {
      throw new Error('Highlight manager not available');
    }
    const { start, end, chromosome, label, color } = params;
    if (start === undefined && end === undefined) {
      throw new Error('Start or end position is required');
    }
    const s = start !== undefined ? parseInt(start, 10) : undefined;
    const e = end !== undefined ? parseInt(end, 10) : undefined;
    if ((start !== undefined && isNaN(s)) || (end !== undefined && isNaN(e))) {
      throw new Error('Highlight position must be a valid number');
    }

    const targetChromosome = chromosome || chat.app.currentChromosome;
    if (chat.app.currentSequence && targetChromosome && !chat.app.currentSequence[targetChromosome]) {
      throw new Error(`Chromosome "${targetChromosome}" not found in loaded genome`);
    }

    const highlight = chat.app.highlightManager.addHighlight({
      chromosome: targetChromosome,
      start: s,
      end: e,
      label: label ? String(label) : '',
      color: color || undefined,
      createdBy: 'ai',
    });

    const length = highlight.end - highlight.start + 1;
    return {
      success: true,
      message: `Highlighted ${highlight.chromosome || ''}:${highlight.start}-${highlight.end} (${length} bp)`,
      highlight,
      count: chat.app.highlightManager.listHighlights().length,
    };
  }

  /**
   * Remove a single highlight by id, or by exact 1-based start/end match.
   */
  static removeHighlight(chat, params = {}) {
    if (!chat.app || !chat.app.highlightManager) {
      throw new Error('Highlight manager not available');
    }
    const { id, start, end } = params;
    if (id === undefined && (start === undefined || end === undefined)) {
      throw new Error('Provide a highlight id, or both start and end, to remove');
    }

    const selector = id !== undefined ? { id } : { start: parseInt(start, 10), end: parseInt(end, 10) };
    const removed = chat.app.highlightManager.removeHighlight(selector);

    return {
      success: removed.length > 0,
      message: removed.length > 0 ? `Removed ${removed.length} highlight(s)` : 'No matching highlight found',
      removed,
      count: chat.app.highlightManager.listHighlights().length,
    };
  }

  /**
   * List all persistent highlights for the current tab.
   */
  static listHighlights(chat) {
    if (!chat.app || !chat.app.highlightManager) {
      throw new Error('Highlight manager not available');
    }
    const highlights = chat.app.highlightManager.listHighlights();
    return {
      success: true,
      count: highlights.length,
      highlights,
      message: highlights.length > 0 ? `${highlights.length} highlighted region(s)` : 'No highlighted regions',
    };
  }

  /**
   * Remove every persistent highlight for the current tab.
   */
  static clearHighlights(chat) {
    if (!chat.app || !chat.app.highlightManager) {
      throw new Error('Highlight manager not available');
    }
    const count = chat.app.highlightManager.clearHighlights();
    return {
      success: true,
      message: count > 0 ? `Cleared ${count} highlight(s)` : 'No highlights to clear',
      cleared: count,
      count: 0,
    };
  }
  static getChromosomeList(chat) {
    if (!chat.app || !chat.app.currentSequence) {
      return {
        chromosomes: [],
        count: 0,
        message: 'No genome sequence loaded',
      };
    }

    const chromosomes = Object.keys(chat.app.currentSequence);
    const chromosomeInfo = chromosomes.map(chr => ({
      name: chr,
      length: chat.app.currentSequence[chr].length,
      isSelected: chr === chat.app.currentChromosome,
    }));

    return {
      chromosomes: chromosomeInfo,
      count: chromosomes.length,
      currentChromosome: chat.app.currentChromosome || 'None selected',
    };
  }
  static getTrackStatus(chat) {
    if (!chat.app) {
      throw new Error('Genome browser not initialized');
    }

    const visibleTracks = chat.getVisibleTracks();
    const allTracks = [
      'genes',
      'primers',
      'sequence',
      'gc',
      'variants',
      'reads',
      'proteins',
      'wigTracks',
      'sequenceLine',
      'actions',
      'blast',
    ];

    const trackStatus = allTracks.map(track => ({
      name: track,
      visible: visibleTracks.includes(track),
      description: chat.getTrackDescription(track),
    }));

    return {
      visibleTracks: visibleTracks,
      restrictionSiteOverlays: chat.getRestrictionSiteOverlays(),
      totalTracks: allTracks.length,
      tracks: trackStatus,
    };
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ChatSelectionService;
} else {
  window.ChatSelectionService = ChatSelectionService;
}

class ProteinTrackRenderer {
  static createProteinTrack(trackRenderer, chromosome) {
    const { track, trackContent } = trackRenderer.createTrackBase('proteins', chromosome);
    const viewport = trackRenderer.getCurrentViewport();

    // Get and filter proteins
    const annotations = trackRenderer.genomeBrowser.currentAnnotations[chromosome] || [];
    const proteins = trackRenderer.filterProteinAnnotations(annotations, viewport);

    console.log(`Displaying ${proteins.length} proteins in region ${viewport.start}-${viewport.end}`);

    if (proteins.length === 0) {
      const noProteinsMsg = trackRenderer.createNoDataMessage(
        'No proteins in this region or CDS filtered out',
        'no-proteins-message'
      );
      trackContent.appendChild(noProteinsMsg);
    } else {
      trackRenderer.renderProteinElements(trackContent, proteins, viewport);
    }

    // Restore header state if it was previously hidden
    trackRenderer.restoreHeaderState(track, 'proteins');

    return track;
  }

  /**
   * Filter protein annotations (CDS features)
   */
  static filterProteinAnnotations(trackRenderer, annotations, viewport) {
    if (!trackRenderer.genomeBrowser.shouldShowGeneType('CDS')) return [];
    return trackRenderer.filterFeaturesByViewport(
      annotations
        .filter(feature => feature.type === 'CDS')
        .flatMap(feature => trackRenderer.projectLocalGenBankFeature(feature)),
      viewport
    );
  }

  /**
   * Render protein elements
   */
  static renderProteinElements(trackRenderer, trackContent, proteins, viewport) {
    proteins.forEach((protein, index) => {
      const proteinElement = trackRenderer.createProteinElement(protein, viewport);
      trackContent.appendChild(proteinElement);
    });
  }

  /**
   * Create individual protein element
   */
  static createProteinElement(trackRenderer, protein, viewport) {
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
    trackRenderer.setProteinElementContent(proteinElement, protein, width);

    // Add interaction handlers
    trackRenderer.addProteinElementHandlers(proteinElement, protein);

    return proteinElement;
  }

  /**
   * Set protein element content and tooltip
   */
  static setProteinElementContent(trackRenderer, proteinElement, protein, width) {
    const proteinName =
      trackRenderer.genomeBrowser.getQualifierValue(protein.qualifiers, 'product') ||
      trackRenderer.genomeBrowser.getQualifierValue(protein.qualifiers, 'gene') ||
      trackRenderer.genomeBrowser.getQualifierValue(protein.qualifiers, 'locus_tag') ||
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
  static addProteinElementHandlers(trackRenderer, proteinElement, protein) {
    proteinElement.addEventListener('click', () => {
      trackRenderer.showProteinDetails(protein, trackRenderer.genomeBrowser.currentChromosome);
    });
  }
  static showProteinDetails(trackRenderer, protein, chromosome) {
    protein = protein._genbankSourceFeature || protein;
    const sequence = trackRenderer.genomeBrowser.currentSequence[chromosome];
    let dnaSequence;
    let proteinSequence;
    let position = `${protein.start}-${protein.end}`;
    if (protein.genbankLocationBounds) {
      try {
        const manager = trackRenderer.genomeBrowser.exportManager;
        dnaSequence = manager.extractFeatureSequence(sequence, protein);
        proteinSequence = manager.extractFeatureProtein(sequence, protein);
        position = protein.genbankLocation || protein.location;
      } catch (error) {
        alert(`Protein sequence unavailable: ${error.message}`);
        return;
      }
    } else {
      dnaSequence = sequence.substring(protein.start, protein.end);
      proteinSequence = trackRenderer.genomeBrowser.translateDNA(dnaSequence, protein.strand, protein);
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
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ProteinTrackRenderer;
} else {
  window.ProteinTrackRenderer = ProteinTrackRenderer;
}

/**
 * VariantAnalyzer - Advanced analysis of VCF variants including impact prediction
 */
class VariantAnalyzer {
  constructor(genomeBrowser) {
    this.genomeBrowser = genomeBrowser;
  }

  /**
   * The genetic code a gene is translated with: its own /transl_table, else
   * the one the rest of its chromosome is annotated with, else the standard code.
   */
  getGeneticCode(gene, chromosome) {
    const codes = window.GeneticCodes;
    return (
      codes.forFeature(gene) ||
      codes.forAnnotations(this.genomeBrowser?.currentAnnotations?.[chromosome]) ||
      codes.resolve(1)
    );
  }

  /**
   * Get amino acid name from single letter code
   */
  getAminoAcidName(code) {
    const aminoAcidNames = {
      A: 'Alanine',
      R: 'Arginine',
      N: 'Asparagine',
      D: 'Aspartic Acid',
      C: 'Cysteine',
      E: 'Glutamic Acid',
      Q: 'Glutamine',
      G: 'Glycine',
      H: 'Histidine',
      I: 'Isoleucine',
      L: 'Leucine',
      K: 'Lysine',
      M: 'Methionine',
      F: 'Phenylalanine',
      P: 'Proline',
      S: 'Serine',
      T: 'Threonine',
      W: 'Tryptophan',
      Y: 'Tyrosine',
      V: 'Valine',
      '*': 'Stop Codon',
    };
    return aminoAcidNames[code] || 'Unknown';
  }

  /**
   * Comprehensive variant analysis
   */
  async analyzeVariant(variant) {
    try {
      console.log('Analyzing variant:', variant);

      const type = this.classifyVariantType(variant);
      if (type.lengthChange === null) {
        return {
          basicInfo: this.getBasicVariantInfo(variant),
          location: { region: 'Unresolved', description: 'Position is the reported VCF anchor.' },
          type,
          impact: {
            severity: 'Unknown',
            description: 'Sequence impact requires a resolved reference and one explicit alternate allele.',
            details: [],
          },
          affectedGenes: [],
        };
      }

      const analysis = {
        basicInfo: this.getBasicVariantInfo(variant),
        location: await this.getVariantLocation(variant),
        type,
        impact: null,
        affectedGenes: [],
      };

      // Get affected genes/features
      analysis.affectedGenes = await this.getAffectedGenes(variant);

      // Analyze impact for each affected gene
      for (const gene of analysis.affectedGenes) {
        if (gene.type === 'CDS' || gene.type === 'gene') {
          const geneImpact = await this.analyzeGeneImpact(variant, gene);
          gene.impact = geneImpact;

          // Set overall impact to highest severity found
          if (!analysis.impact || this.compareSeverity(geneImpact.severity, analysis.impact.severity) > 0) {
            analysis.impact = geneImpact;
          }
        }
      }

      // If no CDS impact, provide general genomic impact
      if (!analysis.impact) {
        analysis.impact = this.getGenomicImpact(variant, analysis.type);
      }

      console.log('Variant analysis complete:', analysis);
      return analysis;
    } catch (error) {
      console.error('Error analyzing variant:', error);
      return {
        basicInfo: this.getBasicVariantInfo(variant),
        location: { region: 'Unknown', description: 'Analysis failed' },
        type: this.classifyVariantType(variant),
        impact: {
          severity: 'Unknown',
          description: `Analysis failed: ${error.message}`,
          details: [],
        },
        affectedGenes: [],
        error: error.message,
      };
    }
  }

  /**
   * Get basic variant information
   */
  getBasicVariantInfo(variant) {
    return {
      position: `${variant.chromosome}:${variant.start + 1}`, // Convert to 1-based
      reference: variant.ref,
      alternative: variant.alt,
      quality: variant.quality ?? 'Not specified',
      filter: variant.filter || 'Not specified',
      id: variant.id || 'Not specified',
    };
  }

  /**
   * Classify variant type
   */
  classifyVariantType(variant) {
    const symbolic = /^<([A-Z0-9_.:-]+)>$/i.exec(variant.alt);
    if (symbolic) {
      return { type: 'Symbolic', description: `Symbolic alternate allele (${symbolic[1]})`, lengthChange: null };
    }
    if (!/^[ACGT]+$/i.test(variant.ref) || !/^[ACGT]+$/i.test(variant.alt)) {
      return { type: 'Complex', description: 'Unresolved or multiple alternate alleles', lengthChange: null };
    }
    const refLen = variant.ref.length;
    const altLen = variant.alt.length;

    if (refLen === altLen && refLen === 1) {
      return {
        type: 'SNV',
        description: 'Single Nucleotide Variant',
        lengthChange: 0,
      };
    } else if (refLen === altLen && refLen > 1) {
      return {
        type: 'MNV',
        description: 'Multiple Nucleotide Variant',
        lengthChange: 0,
      };
    } else if (altLen > refLen) {
      return {
        type: 'Insertion',
        description: 'Insertion',
        lengthChange: altLen - refLen,
      };
    } else if (altLen < refLen) {
      return {
        type: 'Deletion',
        description: 'Deletion',
        lengthChange: altLen - refLen,
      };
    } else {
      return {
        type: 'Complex',
        description: 'Complex Structural Variant',
        lengthChange: altLen - refLen,
      };
    }
  }

  /**
   * Get variant genomic location context
   */
  async getVariantLocation(variant) {
    try {
      // Check if variant is in any annotated features
      const chromosome = variant.chromosome;
      const position = variant.start;

      if (this.genomeBrowser.currentAnnotations && this.genomeBrowser.currentAnnotations[chromosome]) {
        const annotations = this.genomeBrowser.currentAnnotations[chromosome];
        const overlappingFeatures = annotations.filter(feature => position >= feature.start && position <= feature.end);

        if (overlappingFeatures.length > 0) {
          const primaryFeature = overlappingFeatures[0];
          return {
            region: primaryFeature.type,
            description: `Within ${primaryFeature.type}: ${primaryFeature.qualifiers?.gene || primaryFeature.qualifiers?.locus_tag || 'Unknown'}`,
            features: overlappingFeatures,
          };
        }
      }

      return {
        region: 'Intergenic',
        description: 'Located in intergenic region',
        features: [],
      };
    } catch (error) {
      console.error('Error getting variant location:', error);
      return {
        region: 'Unknown',
        description: 'Could not determine location',
        features: [],
      };
    }
  }

  /**
   * Get affected genes/features
   */
  async getAffectedGenes(variant) {
    const affectedGenes = [];

    try {
      const chromosome = variant.chromosome;
      const varStart = variant.start;
      const varEnd = variant.end;

      if (this.genomeBrowser.currentAnnotations && this.genomeBrowser.currentAnnotations[chromosome]) {
        const annotations = this.genomeBrowser.currentAnnotations[chromosome];

        // Find all overlapping features
        const overlappingFeatures = annotations.filter(feature => {
          return (
            (varStart >= feature.start && varStart <= feature.end) ||
            (varEnd >= feature.start && varEnd <= feature.end) ||
            (varStart <= feature.start && varEnd >= feature.end)
          );
        });

        for (const feature of overlappingFeatures) {
          affectedGenes.push({
            ...feature,
            overlapType: this.getOverlapType(variant, feature),
          });
        }
      }
    } catch (error) {
      console.error('Error getting affected genes:', error);
    }

    return affectedGenes;
  }

  /**
   * Determine overlap type between variant and feature
   */
  getOverlapType(variant, feature) {
    const varStart = variant.start;
    const varEnd = variant.end;
    const featStart = feature.start;
    const featEnd = feature.end;

    if (varStart >= featStart && varEnd <= featEnd) {
      return 'within';
    } else if (varStart <= featStart && varEnd >= featEnd) {
      return 'encompasses';
    } else if (varStart < featStart && varEnd >= featStart) {
      return 'upstream_overlap';
    } else if (varStart <= featEnd && varEnd > featEnd) {
      return 'downstream_overlap';
    } else {
      return 'adjacent';
    }
  }

  /**
   * Analyze impact on specific gene
   */
  async analyzeGeneImpact(variant, gene) {
    try {
      const chromosome = variant.chromosome;
      const variantPos = variant.start; // 0-based position
      const geneStart = gene.start;
      const geneEnd = gene.end;
      const strand = gene.strand || '+';

      // Get gene sequence
      const geneSequence = await this.genomeBrowser.getSequenceForRegion(chromosome, geneStart, geneEnd);

      if (!geneSequence) {
        throw new Error('Could not retrieve gene sequence');
      }

      // Calculate relative position within gene
      const relativePos = variantPos - geneStart;

      // Handle strand orientation
      let workingSequence = geneSequence;
      let workingRelativePos = relativePos;

      if (strand === '-') {
        workingSequence = this.reverseComplement(geneSequence);
        workingRelativePos = geneSequence.length - relativePos - 1;
      }

      // Apply variant to sequence
      const mutatedSequence = this.applyVariantToSequence(
        workingSequence,
        workingRelativePos,
        variant.ref,
        variant.alt
      );

      // Analyze protein impact if this is a CDS
      if (gene.type === 'CDS') {
        return await this.analyzeCDSImpact(workingSequence, mutatedSequence, workingRelativePos, variant, gene);
      } else {
        return this.analyzeNonCodingImpact(variant, gene);
      }
    } catch (error) {
      console.error('Error analyzing gene impact:', error);
      return {
        severity: 'Unknown',
        description: `Analysis failed: ${error.message}`,
        details: [],
      };
    }
  }

  /**
   * Apply variant to DNA sequence
   */
  applyVariantToSequence(sequence, position, ref, alt) {
    if (position < 0 || position >= sequence.length) {
      throw new Error('Variant position outside sequence bounds');
    }

    // Verify reference matches
    const actualRef = sequence.substr(position, ref.length);
    if (actualRef.toUpperCase() !== ref.toUpperCase()) {
      console.warn(`Reference mismatch at position ${position}: expected ${ref}, found ${actualRef}`);
    }

    // Apply the change
    return sequence.substring(0, position) + alt + sequence.substring(position + ref.length);
  }

  /**
   * Analyze impact on CDS (protein-coding sequence)
   */
  async analyzeCDSImpact(originalSeq, mutatedSeq, variantPos, variant, gene) {
    const details = [];
    let severity = 'Unknown';
    let description = '';

    try {
      // Find reading frame (variant position relative to start of CDS)
      const codonPosition = Math.floor(variantPos / 3);
      const codonOffset = variantPos % 3;
      const lengthChange = variant.alt.length - variant.ref.length;

      // Translate original and mutated sequences
      const geneticCode = this.getGeneticCode(gene, variant.chromosome);
      const originalProtein = this.translateDNA(originalSeq, geneticCode);
      const mutatedProtein = this.translateDNA(mutatedSeq, geneticCode);

      const lengths =
        originalSeq.length === mutatedSeq.length ? originalSeq.length : `${originalSeq.length} → ${mutatedSeq.length}`;
      details.push(`CDS length: ${lengths} bp`);
      details.push(`Codon: ${codonPosition + 1} (base ${codonOffset + 1} of 3)`);

      // Analyze impact type
      if (lengthChange % 3 !== 0) {
        // Frameshift mutation
        severity = 'High';
        description = 'Frameshift mutation';
        details.push('Frameshift: Length change not divisible by 3');

        // Check for premature stop
        const stopIndex = mutatedProtein.indexOf('*');
        const originalStopIndex = originalProtein.indexOf('*');

        if (stopIndex !== -1 && stopIndex < originalStopIndex) {
          details.push(`Premature stop: Stop codon introduced at position ${stopIndex + 1}`);
          severity = 'High';
        }
      } else if (lengthChange === 0) {
        // Point mutation or MNV
        if (codonPosition < originalProtein.length && codonPosition < mutatedProtein.length) {
          const originalAA = originalProtein[codonPosition];
          const mutatedAA = mutatedProtein[codonPosition];

          if (originalAA !== mutatedAA) {
            if (mutatedAA === '*') {
              severity = 'High';
              description = 'Nonsense mutation (creates stop codon)';
              details.push(`Amino acid: ${originalAA} → ${mutatedAA} (${this.getAminoAcidName(originalAA)} → Stop)`);
            } else if (originalAA === '*') {
              severity = 'High';
              description = 'Stop codon loss';
              details.push(`Amino acid: ${originalAA} → ${mutatedAA} (Stop → ${this.getAminoAcidName(mutatedAA)})`);
            } else {
              severity = 'Moderate';
              description = 'Missense mutation';
              details.push(
                `Amino acid: ${originalAA} → ${mutatedAA} (${this.getAminoAcidName(originalAA)} → ${this.getAminoAcidName(mutatedAA)})`
              );
            }
          } else {
            severity = 'Low';
            description = 'Synonymous mutation';
            details.push(`Amino acid: ${originalAA} (${this.getAminoAcidName(originalAA)}) unchanged`);
          }
        }
      } else {
        // In-frame insertion/deletion
        severity = 'Moderate';
        if (lengthChange > 0) {
          description = 'In-frame insertion';
          details.push(`Insertion: ${lengthChange} nucleotides added`);
        } else {
          description = 'In-frame deletion';
          details.push(`Deletion: ${Math.abs(lengthChange)} nucleotides removed`);
        }
      }

      // Add codon change details
      if (codonPosition < Math.floor(originalSeq.length / 3)) {
        const originalCodonStart = codonPosition * 3;
        const originalCodon = originalSeq.substr(originalCodonStart, 3);

        let mutatedCodon = '';
        if (codonPosition < Math.floor(mutatedSeq.length / 3)) {
          mutatedCodon = mutatedSeq.substr(originalCodonStart, 3);
        }

        if (originalCodon && mutatedCodon) {
          details.push(`Codon change: ${originalCodon} → ${mutatedCodon}`);
        }
      }

      // Add gene information
      const geneName = gene.qualifiers?.gene || gene.qualifiers?.locus_tag || 'Unknown';
      const product = gene.qualifiers?.product || 'Unknown protein';
      details.push(`Gene: ${geneName}`);
      details.push(`Product: ${product}`);
    } catch (error) {
      console.error('Error in CDS impact analysis:', error);
      severity = 'Unknown';
      description = `CDS analysis failed: ${error.message}`;
      details.push(`Error: ${error.message}`);
    }

    return {
      severity,
      description,
      details,
      type: 'CDS',
    };
  }

  /**
   * Analyze impact on non-coding features
   */
  analyzeNonCodingImpact(variant, gene) {
    const details = [];
    let severity = 'Low';
    let description = 'Non-coding variant';

    const geneName = gene.qualifiers?.gene || gene.qualifiers?.locus_tag || 'Unknown';
    const featureType = gene.type || 'Unknown';

    details.push(`Feature: ${geneName} (${featureType})`);

    switch (featureType.toLowerCase()) {
      case 'rrna':
        severity = 'Moderate';
        description = 'rRNA gene variant';
        details.push('May affect ribosomal function');
        break;
      case 'trna':
        severity = 'Moderate';
        description = 'tRNA gene variant';
        details.push('May affect translation');
        break;
      case 'regulatory':
      case 'promoter':
        severity = 'Moderate';
        description = 'Regulatory region variant';
        details.push('May affect gene expression');
        break;
      default:
        severity = 'Low';
        description = `${featureType} variant`;
        details.push('Impact on non-coding element');
    }

    return {
      severity,
      description,
      details,
      type: featureType,
    };
  }

  /**
   * Get genomic impact for variants not in annotated features
   */
  getGenomicImpact(variant, variantType) {
    return {
      severity: 'Low',
      description: `Intergenic ${variantType.description.toLowerCase()}`,
      details: [
        'Variant located in intergenic region',
        'Unlikely to have direct protein impact',
        'May affect regulatory elements',
      ],
      type: 'Intergenic',
    };
  }

  /**
   * Translate DNA sequence to protein
   */
  translateDNA(dnaSequence, geneticCode = this.getGeneticCode(null, null)) {
    const codes = window.GeneticCodes;
    let protein = '';

    for (let i = 0; i < dnaSequence.length - 2; i += 3) {
      const codon = dnaSequence.substr(i, 3).toUpperCase();
      const aminoAcid = codes.translateCodon(codon, geneticCode);
      protein += aminoAcid;

      // Stop at first stop codon
      if (aminoAcid === '*') {
        break;
      }
    }

    return protein;
  }

  /**
   * Get reverse complement of DNA sequence
   */
  reverseComplement(sequence) {
    const processing =
      typeof module !== 'undefined' && module.exports
        ? require('./UnifiedSequenceProcessing')
        : window.UnifiedSequenceProcessing;
    return processing.reverseComplement(sequence, { caseSensitive: true, validateInput: false }).sequence;
  }

  /**
   * Compare severity levels
   */
  compareSeverity(severity1, severity2) {
    const severityLevels = {
      Low: 1,
      Moderate: 2,
      High: 3,
      Unknown: 0,
    };

    return (severityLevels[severity1] || 0) - (severityLevels[severity2] || 0);
  }

  /**
   * Generate detailed HTML report for variant analysis
   */
  generateVariantReport(analysis) {
    const { basicInfo, location, type, impact, affectedGenes } = analysis;
    const text = value => this.genomeBrowser.escapeHtml(String(value ?? ''));
    const field = value => (value == null || value === '.' || value === 'Not specified' ? '—' : text(value));
    const allele = value => {
      if (typeof value !== 'string' || value.length <= 24) return field(value);
      const preview = `${value.slice(0, 6)}…${value.slice(-4)}`;
      return `<details><summary>${text(preview)}</summary>${text(value)}</details>`;
    };
    const severity = value => {
      const level = String(value).toLowerCase();
      const tone = ['high', 'moderate', 'low'].includes(level) ? level : 'unknown';
      return `<span class="vr-severity vr-${tone}">${text(value)}</span>`;
    };
    const details = impact.details.map(detail => {
      const separator = detail.indexOf(': ');
      if (separator < 0) return `<div class="vr-note">${text(detail)}</div>`;
      const label = detail.slice(0, separator);
      const value = detail.slice(separator + 2);
      const useMono = ['CDS length', 'Codon', 'Codon change', 'Amino acid'].includes(label);
      return `<div class="vr-row"><span>${text(label)}</span>
        <span class="${useMono ? 'vr-mono' : ''}">${text(value)}</span></div>`;
    });

    const features = affectedGenes.map(gene => {
      const qualifier = key => this.genomeBrowser.getQualifierValue(gene.qualifiers, key);
      const name = qualifier('gene') || qualifier('locus_tag');
      const product = qualifier('product');
      return `<li>
        <div class="vr-line">
          <span><strong>${text(name || gene.type)}</strong> ${name ? text(gene.type) : ''}</span>
          <span class="vr-mono">${text(gene.start)}–${text(gene.end)}${gene.strand ? ` (${text(gene.strand)})` : ''}</span>
        </div>
        ${product ? `<div>${text(product)}</div>` : ''}
        ${gene.impact ? `<div class="vr-effect">${severity(gene.impact.severity)} ${text(gene.impact.description)}</div>` : ''}
      </li>`;
    });

    const id = field(basicInfo.id);
    return `<div class="variant-analysis-report">
      <div class="vr-line">
        <strong class="vr-locus vr-mono">${text(basicInfo.position)}</strong>
        <span>${text(type.description)}</span>
      </div>
      <dl class="vr-fields">
        <div><dt>REF</dt><dd data-field="ref">${allele(basicInfo.reference)}</dd></div>
        <div><dt>ALT</dt><dd data-field="alt">${allele(basicInfo.alternative)}</dd></div>
        <div><dt>QUAL</dt><dd data-field="qual">${field(basicInfo.quality)}</dd></div>
        <div><dt>FILTER</dt><dd data-field="filter">${field(basicInfo.filter)}</dd></div>
      </dl>
      ${id !== '—' ? `<div class="vr-row"><span>ID</span><span class="vr-mono">${id}</span></div>` : ''}
      <h4>Predicted impact</h4>
      <div class="vr-effect">${severity(impact.severity)} <strong>${text(impact.description)}</strong></div>
      ${details.join('')}
      <h4>Genomic context</h4>
      <div class="vr-row"><span>Region</span><span>${text(location.region)}</span></div>
      ${!location.features ? `<div class="vr-note">${text(location.description)}</div>` : ''}
      ${
        features.length
          ? `<h4>Overlapping features (${features.length})</h4>
        <ul class="vr-features">${features.join('')}</ul>`
          : ''
      }
    </div>`;
  }
}

// Make VariantAnalyzer globally available
window.VariantAnalyzer = VariantAnalyzer;

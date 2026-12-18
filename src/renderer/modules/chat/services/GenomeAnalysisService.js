// @ts-check
/**
 * GenomeAnalysisService - Extracted from ChatManager
 */
class GenomeAnalysisService {
  constructor(app, chatManager) {
    this.app = app;
    this.chatManager = chatManager;
  }

  async getGenomeInfo(params = {}) {
    if (!this.app || !this.app.currentSequence) {
      throw new Error('No genome data loaded');
    }

    const { include_statistics = true, include_annotations = true, include_chromosomes = true } = params;

    const sequenceLength = Object.values(this.app.currentSequence).reduce((acc, seq) => acc + seq.length, 0);

    const genomeInfo = {
      name: this.app.fileManager?.currentGenome?.name || 'Unknown',
      length: this.app.sequenceLength || sequenceLength,
      loadedFiles: this.app.loadedFiles || [],
    };

    if (include_chromosomes) {
      genomeInfo.chromosomes = Object.keys(this.app.currentSequence);
    }

    // Comprehensive statistical counts by gene type (e.g., CDS, tRNA, rRNA)
    if (include_annotations && this.app.currentAnnotations) {
      let totalFeatures = 0;
      const featureCounts = {};

      const chromosomes = Object.keys(this.app.currentAnnotations);
      for (const chr of chromosomes) {
        const features = this.app.currentAnnotations[chr] || [];
        totalFeatures += features.length;

        for (const feature of features) {
          const type = feature.type || 'unknown';
          featureCounts[type] = (featureCounts[type] || 0) + 1;
        }
      }

      genomeInfo.annotations = {
        hasData: true,
        totalFeatures,
        featureCounts,
      };
    } else {
      genomeInfo.annotations = {
        hasData: false,
        totalFeatures: 0,
        featureCounts: {},
      };
    }

    // Comprehensive sequence statistics per chromosome
    if (include_statistics) {
      const chromosomeStats = {};
      const chroms = Object.keys(this.app.currentSequence);
      for (const chr of chroms) {
        const seq = this.app.currentSequence[chr];
        const gcCount = (seq.match(/[GgCc]/g) || []).length;
        const gcPercent = Math.round((gcCount / seq.length) * 10000) / 100;

        chromosomeStats[chr] = {
          length: seq.length,
          gcPercent: gcPercent,
        };
      }
      genomeInfo.statistics = { chromosomeStats };
    }

    return {
      success: true,
      genomeInfo,
    };
  }

  async getSequence(params) {
    const { chromosome, start, end } = this._normalizeRegionParams(params);
    if (this.app && this.app.getSequenceForRegion) {
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start) {
        throw new Error('Invalid sequence range');
      }
      const sequence = await this.app.getSequenceForRegion(chromosome, start, end);
      if (typeof sequence !== 'string' || sequence.length !== end - start + 1) {
        throw new Error('Sequence retrieval did not cover the requested range');
      }
      const result = { chromosome, start, end, sequence, length: sequence.length };
      if (params.strand === '-' || params.strand === 'both') {
        const reversed = window.UnifiedSequenceProcessing.reverseComplement(sequence, {
          caseSensitive: true,
          validateInput: false,
        });
        if (!reversed.success) throw new Error(reversed.error);
        if (params.strand === '-') result.sequence = reversed.sequence;
        else result.reverseComplement = reversed.sequence;
      }
      if (params.strand) result.strand = params.strand;
      return result;
    }
    throw new Error('Sequence retrieval not available');
  }

  async calcRegionGc(params = {}) {
    const { chromosome, start, end } = this._normalizeRegionParams(params);

    if (!this.app?.currentSequence?.[chromosome]) {
      throw new Error(`Chromosome ${chromosome} not loaded`);
    }

    const chromosomeLength = this.app.currentSequence[chromosome].length;
    if (!Number.isFinite(start) || !Number.isFinite(end)) {
      throw new Error('calc_region_gc requires numeric start and end coordinates or an active current region');
    }
    if (start < 1 || end < 1 || start > chromosomeLength || end > chromosomeLength) {
      throw new Error(
        `calc_region_gc region ${chromosome}:${start}-${end} is outside chromosome bounds (1-${chromosomeLength})`
      );
    }
    if (start > end) {
      throw new Error(`calc_region_gc start (${start}) must be less than or equal to end (${end})`);
    }

    let sequence;
    if (this.app && typeof this.app.getSequenceForRegion === 'function') {
      sequence = await this.app.getSequenceForRegion(chromosome, start, end);
    } else {
      sequence = this.app.currentSequence[chromosome].substring(start - 1, end);
    }

    const normalizedSequence = String(sequence || '')
      .replace(/\s/g, '')
      .toUpperCase();
    const gcCount = (normalizedSequence.match(/[GC]/g) || []).length;
    const atCount = (normalizedSequence.match(/[AT]/g) || []).length;
    const nCount = (normalizedSequence.match(/N/g) || []).length;
    const length = normalizedSequence.length;
    const gcContent = length > 0 ? Math.round((gcCount / length) * 10000) / 100 : 0;
    const atContent = length > 0 ? Math.round((atCount / length) * 10000) / 100 : 0;

    return {
      success: true,
      chromosome,
      start,
      end,
      region: `${chromosome}:${start}-${end}`,
      length,
      gcContent,
      gcPercent: gcContent,
      atContent,
      gcCount,
      atCount,
      nCount,
      sequence,
    };
  }

  _geneticCodes() {
    if (typeof window !== 'undefined' && window.GeneticCodes) return window.GeneticCodes;
    if (typeof module !== 'undefined' && module.exports) return require('../../GeneticCodes');
    throw new Error('Genetic code tables are not loaded');
  }

  /**
   * Pick the genetic code for a codon analysis: the one the caller asked for,
   * else the one the features are annotated with, else the standard code.
   */
  _resolveCodonModel(params = {}, features = []) {
    const codes = this._geneticCodes();
    const requested = params.genetic_code ?? params.geneticCode ?? params.transl_table ?? params.translation_table;
    const table =
      requested !== undefined && requested !== null && requested !== ''
        ? codes.require(requested)
        : codes.forAnnotations(features) || codes.resolve(1);
    return { table, geneticCode: table.codons, synonymousCodons: codes.synonymousCodons(table) };
  }

  _isReverseStrand(strand) {
    return strand === -1 || strand === '-' || strand === '-1';
  }

  _reverseComplement(sequence) {
    return window.UnifiedSequenceProcessing.reverseComplement(sequence, {
      caseSensitive: false,
      validateInput: false,
    }).sequence;
  }

  /**
   * Coding-strand sequence of a feature, starting at its first complete codon
   * (/codon_start). Joined locations are spliced when the export manager can
   * resolve them; otherwise the feature span is used.
   */
  async _codingSequence(chromosome, feature) {
    let sequence = null;
    const fullSequence = this.app.currentSequence?.[chromosome];
    if (typeof fullSequence === 'string' && typeof this.app.exportManager?.extractFeatureSequence === 'function') {
      try {
        sequence = this.app.exportManager.extractFeatureSequence(fullSequence, feature);
      } catch (error) {
        sequence = null;
      }
    }
    if (!sequence) {
      sequence = await this.app.getSequenceForRegion(chromosome, feature.start, feature.end);
      if (this._isReverseStrand(feature.strand)) sequence = this._reverseComplement(sequence);
    }
    const codonStartValue = feature.qualifiers?.codon_start;
    const codonStart = Number(Array.isArray(codonStartValue) ? codonStartValue[0] : codonStartValue) || 1;
    return String(sequence || '')
      .toUpperCase()
      .slice([1, 2, 3].includes(codonStart) ? codonStart - 1 : 0);
  }

  /**
   * Find the feature a gene name or locus tag refers to. An exact match wins
   * over a partial one, and a CDS over the gene feature that shares its name.
   */
  _findCodingFeature(identifier, chromosome) {
    const wanted = String(identifier).trim().toLowerCase();
    const annotations = this.app.currentAnnotations || {};
    const chromosomes = chromosome
      ? [chromosome]
      : [this.app.currentChromosome, ...Object.keys(annotations)].filter(
          (chr, index, all) => chr && all.indexOf(chr) === index
        );
    const namesOf = feature => {
      const qualifiers = feature.qualifiers || {};
      return [feature.name, feature.locusTag, qualifiers.gene, qualifiers.locus_tag, qualifiers.old_locus_tag]
        .flat()
        .filter(value => typeof value === 'string' && value)
        .map(value => value.toLowerCase());
    };

    let partial = null;
    for (const chr of chromosomes) {
      const features = annotations[chr] || [];
      const exact = features.filter(feature => namesOf(feature).includes(wanted));
      if (exact.length > 0) {
        return { chromosome: chr, feature: exact.find(feature => feature.type === 'CDS') || exact[0], features };
      }
      if (!partial) {
        const loose = features.filter(feature => namesOf(feature).some(name => name.includes(wanted)));
        if (loose.length > 0) {
          partial = { chromosome: chr, feature: loose.find(feature => feature.type === 'CDS') || loose[0], features };
        }
      }
    }
    return partial;
  }

  /**
   * Codon usage of one coding sequence, given directly or by gene name or locus tag.
   */
  async codonUsageAnalysis(params = {}) {
    const { sequence } = params;
    // Older registry snapshots supplied "current" as the chromosome default.
    const chromosome =
      params.chromosome === 'current' && !this.app?.currentSequence?.current && !this.app?.currentAnnotations?.current
        ? this.app?.currentChromosome
        : params.chromosome;
    if (params.chromosome === 'current' && !chromosome) throw new Error('No chromosome is currently selected');
    const includeStatistics = params.include_statistics ?? params.includeStatistics ?? true;
    if (
      (params.window_size !== undefined && params.window_size !== 0) ||
      (params.step_size !== undefined && params.step_size !== 1)
    ) {
      throw new Error('Sliding windows are unsupported. Supply a single sequence or genomic feature.');
    }
    if (params.normalize_sequence === false) {
      throw new Error('Sequence normalization is automatic. Omit normalize_sequence.');
    }
    const geneName = params.geneName ?? params.gene_name ?? params.gene;
    const locusTag = params.locusTag ?? params.locus_tag;

    let analysisSequence;
    let geneInfo = null;
    let contextFeatures = [];

    if (sequence !== undefined) {
      if (typeof sequence !== 'string') throw new Error('Sequence must be a nucleotide string');
      analysisSequence = sequence.replace(/\s/g, '').toUpperCase().replace(/U/g, 'T');
      if (!/^[ACGTRYSWKMBDHVN]+$/.test(analysisSequence)) {
        throw new Error('Sequence must contain only nucleotide codes (A, C, G, T/U and IUPAC ambiguity codes)');
      }
      if (chromosome) {
        const annotations = this.app?.currentAnnotations?.[chromosome];
        if (!annotations && !this.app?.currentSequence?.[chromosome]) {
          throw new Error(`Chromosome "${chromosome}" is not loaded`);
        }
        contextFeatures = annotations || [];
      }
    } else if (geneName || locusTag) {
      if (!this.app || !this.app.currentAnnotations) throw new Error('No annotations loaded');
      const searchTerm = geneName || locusTag;
      if (typeof searchTerm !== 'string' || !searchTerm.trim()) {
        throw new Error('Gene name or locus tag must be a non-empty string');
      }
      const match = this._findCodingFeature(searchTerm, chromosome);
      if (!match) throw new Error(`Gene "${searchTerm}" not found`);

      const feature = match.feature;
      analysisSequence = await this._codingSequence(match.chromosome, feature);
      // The gene's own /transl_table decides before the rest of the record does.
      contextFeatures = feature.qualifiers?.transl_table ? [{ ...feature, type: 'CDS' }] : match.features;
      const qualifier = key => {
        const value = feature.qualifiers?.[key];
        return Array.isArray(value) ? value[0] : value;
      };
      geneInfo = {
        name: qualifier('gene') || feature.name || qualifier('locus_tag') || 'Unknown',
        type: feature.type,
        chromosome: match.chromosome,
        start: feature.start,
        end: feature.end,
        strand: this._isReverseStrand(feature.strand) ? '-' : '+',
        length: feature.end - feature.start + 1,
        product: qualifier('product') || 'Unknown function',
        locusTag: qualifier('locus_tag') || feature.locusTag || 'N/A',
      };
    } else {
      throw new Error('Either sequence, geneName, or locusTag must be provided');
    }

    const { table, geneticCode, synonymousCodons } = this._resolveCodonModel(params, contextFeatures);
    const codonCounts = {};
    const aminoAcidCounts = {};

    let gc3Count = 0;
    // Codons holding an ambiguity code are skipped; a trailing partial codon is ignored.
    for (let i = 0; i < analysisSequence.length - 2; i += 3) {
      const codon = analysisSequence.substring(i, i + 3);
      if (codon[2] === 'G' || codon[2] === 'C') gc3Count++;
      const aminoAcid = geneticCode[codon];
      if (aminoAcid) {
        codonCounts[codon] = (codonCounts[codon] || 0) + 1;
        aminoAcidCounts[aminoAcid] = (aminoAcidCounts[aminoAcid] || 0) + 1;
      }
    }

    const totalCodons = Object.values(codonCounts).reduce((sum, count) => sum + count, 0);
    if (totalCodons === 0) throw new Error('Sequence is empty or too short to contain a codon');

    const summary = {
      geneName: geneName || geneInfo?.name || null,
      locusTag: locusTag || (geneInfo && geneInfo.locusTag !== 'N/A' ? geneInfo.locusTag : null),
      gene: geneInfo,
      geneticCode: { id: table.id, name: table.name },
      totalCodons,
      uniqueCodons: Object.keys(codonCounts).length,
      sequenceLength: analysisSequence.length,
      gcContent: (((analysisSequence.match(/[GC]/g) || []).length * 100) / analysisSequence.length).toFixed(2),
      gc3Content: ((gc3Count * 100) / Math.floor(analysisSequence.length / 3)).toFixed(2),
      analysisType: sequence ? 'sequence' : geneName ? 'geneName' : 'locusTag',
    };
    if (params.organism !== undefined) summary.organism = params.organism;
    if (!includeStatistics) return summary;

    // Relative Synonymous Codon Usage
    const rscu = {};
    const codonPreferences = {};
    for (const [aa, codons] of Object.entries(synonymousCodons)) {
      const aaCount = aminoAcidCounts[aa] || 0;
      if (aaCount === 0) continue;
      if (codons.length === 1) {
        rscu[codons[0]] = 1;
        continue;
      }
      const expectedFreq = aaCount / codons.length;

      codonPreferences[aa] = { aminoAcid: aa, totalCount: aaCount, synonymousCodons: codons.length, codons: [] };
      for (const codon of codons) {
        const observedCount = codonCounts[codon] || 0;
        const rscuValue = observedCount / expectedFreq;
        rscu[codon] = rscuValue;
        codonPreferences[aa].codons.push({
          codon,
          count: observedCount,
          percentage: parseFloat(((observedCount / aaCount) * 100).toFixed(2)),
          rscu: parseFloat(rscuValue.toFixed(3)),
          preference: rscuValue > 1.0 ? 'preferred' : rscuValue < 0.5 ? 'rare' : 'neutral',
        });
      }
      codonPreferences[aa].codons.sort((a, b) => b.percentage - a.percentage);
      codonPreferences[aa].mostPreferred = codonPreferences[aa].codons[0].codon;
      codonPreferences[aa].leastPreferred = codonPreferences[aa].codons[codonPreferences[aa].codons.length - 1].codon;
    }

    const codonUsage = Object.entries(codonCounts)
      .map(([codon, count]) => ({
        codon,
        aminoAcid: geneticCode[codon],
        count,
        frequency: parseFloat(((count / totalCodons) * 100).toFixed(2)),
        rscu: codonPreferences[geneticCode[codon]] ? parseFloat(rscu[codon].toFixed(3)) : null,
      }))
      .sort((a, b) => b.frequency - a.frequency);

    return {
      ...summary,
      // These maps retain the standalone MCP result keys and its per-thousand frequency unit.
      codonCounts,
      aminoAcidCounts,
      codonFrequencies: Object.fromEntries(
        codonUsage.map(({ codon, count }) => [codon, ((count * 1000) / totalCodons).toFixed(2)])
      ),
      rscu,
      codonUsage,
      aminoAcidComposition: aminoAcidCounts,
      codonPreferences,
      mostFrequentCodons: codonUsage.slice(0, 10),
    };
  }

  async genomeCodonUsageAnalysis(params) {
    const { featureType = 'CDS', minLength = 300, maxGenes } = params;
    const { chromosome } = this._normalizeRegionParams(params);

    console.log('🧬 [ChatManager] Starting genome-wide codon usage analysis:', params);

    if (!this.app || !this.app.currentAnnotations) {
      console.error('❌ [ChatManager] No genome data loaded');
      console.error('App exists:', !!this.app);
      console.error('currentAnnotations exists:', !!this.app?.currentAnnotations);
      throw new Error('No genome data loaded');
    }

    // Debug: Log the current annotations structure
    console.log('🔍 [ChatManager] currentAnnotations structure:', {
      type: typeof this.app.currentAnnotations,
      isArray: Array.isArray(this.app.currentAnnotations),
      keys: Object.keys(this.app.currentAnnotations),
      keysCount: Object.keys(this.app.currentAnnotations).length,
      sample: Object.keys(this.app.currentAnnotations).slice(0, 3),
    });

    // Get all chromosomes to analyze
    const chromosomes = chromosome ? [chromosome] : Object.keys(this.app.currentAnnotations);

    console.log('📊 [ChatManager] Chromosomes to analyze:', {
      requested: chromosome,
      found: chromosomes,
      count: chromosomes.length,
    });

    if (chromosomes.length === 0) {
      console.error('❌ [ChatManager] No chromosomes found');
      console.error('Available keys in currentAnnotations:', Object.keys(this.app.currentAnnotations));
      console.error('Data structure type:', typeof this.app.currentAnnotations);
      console.error('Is array?', Array.isArray(this.app.currentAnnotations));

      // Check alternative data sources
      if (this.app.annotations) {
        console.log('🔍 Found alternative: app.annotations', Object.keys(this.app.annotations));
      }
      if (this.app.genomeData) {
        console.log('🔍 Found alternative: app.genomeData', Object.keys(this.app.genomeData));
      }

      throw new Error(
        'No chromosomes found in loaded genome. The genome file may not have been loaded properly or the annotation data is empty.'
      );
    }

    // Genetic code and synonymous codon groups. An explicit genetic_code wins;
    // otherwise the code the genome's own CDS features are annotated with.
    const annotatedFeatures = chromosomes.flatMap(chr => this.app.currentAnnotations[chr] || []);
    const codonModel = this._resolveCodonModel(params, annotatedFeatures);
    const geneticCode = codonModel.geneticCode;
    const synonymousCodons = codonModel.synonymousCodons;

    // Genome-wide codon counts
    const genomeCodonCounts = {};
    const genomeAminoAcidCounts = {};
    let totalGenes = 0;
    let totalCodons = 0;
    let totalSequenceLength = 0;
    const geneResults = [];

    // Iterate through all chromosomes
    for (const chr of chromosomes) {
      const features = this.app.currentAnnotations[chr] || [];

      // Filter for CDS features
      const cdsFeatures = features.filter(f => f.type === featureType);

      for (const feature of cdsFeatures) {
        // Apply length filter
        const featureLength = feature.end - feature.start + 1;
        if (featureLength < minLength) {
          continue;
        }

        // Apply max genes limit if specified
        if (maxGenes && totalGenes >= maxGenes) {
          break;
        }

        try {
          // Coding-strand sequence of this feature, read from its first full codon
          const featureSeq = await this._codingSequence(chr, feature);

          // Count codons in this feature
          for (let i = 0; i < featureSeq.length - 2; i += 3) {
            const codon = featureSeq.substring(i, i + 3);
            const aminoAcid = geneticCode[codon];

            if (aminoAcid) {
              genomeCodonCounts[codon] = (genomeCodonCounts[codon] || 0) + 1;
              genomeAminoAcidCounts[aminoAcid] = (genomeAminoAcidCounts[aminoAcid] || 0) + 1;
              totalCodons++;
            }
          }

          totalSequenceLength += featureSeq.length;
          totalGenes++;

          geneResults.push({
            chromosome: chr,
            name: feature.name || feature.id,
            locusTag: feature.locusTag,
            start: feature.start,
            end: feature.end,
            length: featureLength,
            strand: feature.strand,
          });
        } catch (error) {
          console.warn(`Failed to analyze gene ${feature.name || feature.id}:`, error);
          continue;
        }
      }

      // Break if maxGenes reached
      if (maxGenes && totalGenes >= maxGenes) {
        break;
      }
    }

    if (totalGenes === 0) {
      throw new Error(`No ${featureType} features found matching criteria (minLength: ${minLength})`);
    }

    // Calculate genome-wide RSCU and preferences
    const genomeRSCU = {};
    const genomeCodonPreferences = {};

    for (const [aa, codons] of Object.entries(synonymousCodons)) {
      const aaCount = genomeAminoAcidCounts[aa] || 0;
      if (aaCount > 0) {
        const expectedFreq = codons.length > 1 ? aaCount / codons.length : aaCount;

        genomeCodonPreferences[aa] = {
          aminoAcid: aa,
          totalCount: aaCount,
          synonymousCodons: codons.length,
          codons: [],
          statistics: {},
        };

        // Calculate RSCU for each codon
        for (const codon of codons) {
          const observedCount = genomeCodonCounts[codon] || 0;
          const rscuValue = expectedFreq > 0 ? observedCount / expectedFreq : 0;
          genomeRSCU[codon] = rscuValue;

          // Classify preference level
          let preference = 'neutral';
          if (codons.length > 1) {
            if (rscuValue > 1.5) preference = 'highly preferred';
            else if (rscuValue > 1.0) preference = 'preferred';
            else if (rscuValue < 0.3) preference = 'highly rare';
            else if (rscuValue < 0.6) preference = 'rare';
          }

          genomeCodonPreferences[aa].codons.push({
            codon: codon,
            count: observedCount,
            percentage: aaCount > 0 ? parseFloat(((observedCount / aaCount) * 100).toFixed(2)) : 0,
            rscu: parseFloat(rscuValue.toFixed(3)),
            preference: preference,
          });
        }

        // Sort codons by usage within each amino acid (descending)
        genomeCodonPreferences[aa].codons.sort((a, b) => b.percentage - a.percentage);

        // Set most and least preferred
        if (genomeCodonPreferences[aa].codons.length > 0) {
          genomeCodonPreferences[aa].mostPreferred = genomeCodonPreferences[aa].codons[0].codon;
          genomeCodonPreferences[aa].leastPreferred =
            genomeCodonPreferences[aa].codons[genomeCodonPreferences[aa].codons.length - 1].codon;

          // Calculate usage statistics for multi-codon amino acids
          if (codons.length > 1) {
            const usagePercentages = genomeCodonPreferences[aa].codons.map(c => c.percentage);
            const mean = usagePercentages.reduce((sum, p) => sum + p, 0) / usagePercentages.length;
            const variance =
              usagePercentages.reduce((sum, p) => sum + Math.pow(p - mean, 2), 0) / usagePercentages.length;
            const stdDev = Math.sqrt(variance);

            // Calculate Effective Number of Codons (ENC) for this amino acid
            // ENC = 1 / sum(p_i^2) where p_i is the proportion of each codon
            const encValue =
              1 /
              genomeCodonPreferences[aa].codons.reduce((sum, c) => {
                const proportion = c.percentage / 100;
                return sum + proportion * proportion;
              }, 0);

            genomeCodonPreferences[aa].statistics = {
              mean: parseFloat(mean.toFixed(2)),
              stdDev: parseFloat(stdDev.toFixed(2)),
              coefficientOfVariation: mean > 0 ? parseFloat(((stdDev / mean) * 100).toFixed(2)) : 0,
              effectiveNumberOfCodons: parseFloat(encValue.toFixed(2)),
              biasStrength: parseFloat((((codons.length - encValue) / (codons.length - 1)) * 100).toFixed(2)), // 0-100% bias strength
            };
          } else {
            genomeCodonPreferences[aa].statistics = {
              mean: 100,
              stdDev: 0,
              coefficientOfVariation: 0,
              effectiveNumberOfCodons: 1,
              biasStrength: 0, // No bias for single-codon amino acids
            };
          }
        }
      }
    }

    // Calculate overall codon usage
    const genomeCodonUsage = Object.entries(genomeCodonCounts)
      .map(([codon, count]) => ({
        codon: codon,
        aminoAcid: geneticCode[codon],
        count: count,
        frequency: parseFloat(((count / totalCodons) * 100).toFixed(2)),
        rscu: genomeRSCU[codon] ? parseFloat(genomeRSCU[codon].toFixed(3)) : null,
      }))
      .sort((a, b) => b.frequency - a.frequency);

    // Calculate GC content at different codon positions
    const gcByPosition = { pos1: 0, pos2: 0, pos3: 0 };
    for (const [codon, count] of Object.entries(genomeCodonCounts)) {
      if (codon.length === 3) {
        if (codon[0] === 'G' || codon[0] === 'C') gcByPosition.pos1 += count;
        if (codon[1] === 'G' || codon[1] === 'C') gcByPosition.pos2 += count;
        if (codon[2] === 'G' || codon[2] === 'C') gcByPosition.pos3 += count;
      }
    }

    const gcContent = {
      position1: parseFloat(((gcByPosition.pos1 / totalCodons) * 100).toFixed(2)),
      position2: parseFloat(((gcByPosition.pos2 / totalCodons) * 100).toFixed(2)),
      position3: parseFloat(((gcByPosition.pos3 / totalCodons) * 100).toFixed(2)),
      overall: parseFloat(
        (((gcByPosition.pos1 + gcByPosition.pos2 + gcByPosition.pos3) / (totalCodons * 3)) * 100).toFixed(2)
      ),
    };

    console.log(
      `✅ [ChatManager] Genome-wide codon usage analysis complete: ${totalGenes} genes, ${totalCodons} codons`
    );

    // Truncate analyzedGenes to prevent huge response (keep only first 20 as sample)
    const sampleGenes = geneResults.slice(0, 20);

    // Truncate codonPreferences - only include top amino acids with significant bias
    const truncatedPreferences = {};
    const sortedAAs = Object.entries(genomeCodonPreferences)
      .filter(([aa]) => aa !== '*') // Exclude stop codons
      .sort((a, b) => (b[1].statistics?.biasStrength || 0) - (a[1].statistics?.biasStrength || 0))
      .slice(0, 10); // Top 10 amino acids with most bias

    for (const [aa, pref] of sortedAAs) {
      truncatedPreferences[aa] = pref;
    }

    return {
      success: true,
      analysisType: 'genome-wide',
      totalGenes: totalGenes,
      totalCodons: totalCodons,
      totalSequenceLength: totalSequenceLength,
      chromosomes: chromosomes,
      featureType: featureType,
      minLength: minLength,
      geneticCode: { id: codonModel.table.id, name: codonModel.table.name },
      uniqueCodons: Object.keys(genomeCodonCounts).length,
      // Only include top/bottom codons, not full array
      mostFrequentCodons: genomeCodonUsage.slice(0, 10),
      leastFrequentCodons: genomeCodonUsage.slice(-10).reverse(),
      aminoAcidComposition: genomeAminoAcidCounts,
      // Truncated preferences (top 10 by bias strength)
      codonPreferences: truncatedPreferences,
      gcContent: gcContent,
      // Sample of analyzed genes (first 20 only)
      analyzedGenesSample: sampleGenes,
      totalGenesAnalyzed: geneResults.length,
      note: `Showing sample of ${sampleGenes.length} genes out of ${geneResults.length} total. Full data available via ChatBox.`,
    };
  }

  async aminoAcidComposition(params) {
    const { proteinSequence, geneName } = params;

    if (!proteinSequence) {
      throw new Error('Protein sequence is required for amino acid composition analysis');
    }

    // Clean the sequence (remove stop codon if present)
    let cleanSequence = proteinSequence.replace(/\s/g, '').toUpperCase();
    if (cleanSequence.endsWith('*')) {
      cleanSequence = cleanSequence.slice(0, -1);
    }

    // Define amino acids and their properties
    const aminoAcids = [
      'A',
      'R',
      'N',
      'D',
      'C',
      'Q',
      'E',
      'G',
      'H',
      'I',
      'L',
      'K',
      'M',
      'F',
      'P',
      'S',
      'T',
      'W',
      'Y',
      'V',
    ];
    const aminoAcidNames = {
      A: 'Alanine',
      R: 'Arginine',
      N: 'Asparagine',
      D: 'Aspartic acid',
      C: 'Cysteine',
      Q: 'Glutamine',
      E: 'Glutamic acid',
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
    };

    const hydrophobic = ['A', 'V', 'I', 'L', 'M', 'F', 'W', 'Y'];
    const charged = ['R', 'K', 'D', 'E'];
    const polar = ['N', 'Q', 'S', 'T', 'Y'];
    const basic = ['R', 'K', 'H'];
    const acidic = ['D', 'E'];
    const aromatic = ['F', 'W', 'Y'];
    const small = ['A', 'G', 'S'];

    // Count amino acids
    const aaCounts = {};
    aminoAcids.forEach(aa => (aaCounts[aa] = 0));

    for (const aa of cleanSequence) {
      if (aminoAcids.includes(aa)) {
        aaCounts[aa]++;
      }
    }

    const length = cleanSequence.length;

    // Calculate composition
    const composition = aminoAcids
      .map(aa => ({
        aa: aa,
        name: aminoAcidNames[aa],
        count: aaCounts[aa],
        percentage: ((aaCounts[aa] / length) * 100).toFixed(2),
      }))
      .sort((a, b) => b.count - a.count);

    // Calculate property groups
    const hydrophobicCount = hydrophobic.reduce((sum, aa) => sum + aaCounts[aa], 0);
    const chargedCount = charged.reduce((sum, aa) => sum + aaCounts[aa], 0);
    const polarCount = polar.reduce((sum, aa) => sum + aaCounts[aa], 0);
    const basicCount = basic.reduce((sum, aa) => sum + aaCounts[aa], 0);
    const acidicCount = acidic.reduce((sum, aa) => sum + aaCounts[aa], 0);
    const aromaticCount = aromatic.reduce((sum, aa) => sum + aaCounts[aa], 0);
    const smallCount = small.reduce((sum, aa) => sum + aaCounts[aa], 0);

    const properties = {
      hydrophobic: { count: hydrophobicCount, percentage: ((hydrophobicCount / length) * 100).toFixed(2) },
      charged: { count: chargedCount, percentage: ((chargedCount / length) * 100).toFixed(2) },
      polar: { count: polarCount, percentage: ((polarCount / length) * 100).toFixed(2) },
      basic: { count: basicCount, percentage: ((basicCount / length) * 100).toFixed(2) },
      acidic: { count: acidicCount, percentage: ((acidicCount / length) * 100).toFixed(2) },
      aromatic: { count: aromaticCount, percentage: ((aromaticCount / length) * 100).toFixed(2) },
      small: { count: smallCount, percentage: ((smallCount / length) * 100).toFixed(2) },
    };

    return {
      gene: geneName || 'Unknown',
      length: length,
      composition: composition,
      properties: properties,
      mostAbundant: composition.slice(0, 5),
      leastAbundant: composition
        .filter(aa => aa.count > 0)
        .slice(-5)
        .reverse(),
    };
  }

  /**
   * Normalize region parameters (chromosome, start, end) with aliases and fallbacks
   */
  _normalizeRegionParams(params) {
    if (!params) params = {};

    // 1. Extract chromosome with aliases
    let chromosome = params.chromosome || params.chrom || params.chr || params.target;

    // 2. Fallback to app state if missing
    if (!chromosome && this.app) {
      chromosome = this.app.currentChromosome;
    }

    if (!chromosome) {
      throw new Error('No chromosome specified and none currently selected');
    }

    // 3. Extract start/end with aliases
    let start = params.start !== undefined ? params.start : params.begin !== undefined ? params.begin : null;
    let end = params.end !== undefined ? params.end : params.stop !== undefined ? params.stop : null;

    // 4. Fallback to current browser position if positions are missing
    if (start === null && this.app && this.app.currentPosition) {
      start = this.app.currentPosition.start + 1;
    }
    if (end === null && this.app && this.app.currentPosition) {
      end = this.app.currentPosition.end;
    }

    // 5. Hard fallbacks to chromosome boundaries
    if (start === null) start = 1;
    if (end === null && this.app && this.app.currentSequence && this.app.currentSequence[chromosome]) {
      end = this.app.currentSequence[chromosome].length;
    } else if (end === null) {
      // Default small region if length unknown
      end = start + 1000;
    }

    // Ensure numeric
    start = parseInt(start);
    end = parseInt(end);

    return { chromosome, start, end };
  }
}

if (typeof module !== 'undefined' && module.exports) module.exports = GenomeAnalysisService;
if (typeof window !== 'undefined') window.GenomeAnalysisService = GenomeAnalysisService;

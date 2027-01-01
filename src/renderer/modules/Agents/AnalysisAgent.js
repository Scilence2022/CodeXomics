/* global AgentBase */
/**
 * AnalysisAgent - analysis agent
 * Specializes in sequence-analysis and computation functions
 */
class AnalysisAgent extends AgentBase {
  constructor(multiAgentSystem) {
    super(multiAgentSystem, 'analysis', [
      'sequence_analysis',
      'computational_biology',
      'statistical_analysis',
      'pattern_recognition',
    ]);

    this.app = multiAgentSystem.app;
    this.configManager = multiAgentSystem.configManager;
    this.sequenceUtils = null;
  }

  /**
   * Run the concrete initialization logic
   */
  async performInitialization() {
    // Ensure the app is initialized
    if (!this.app) {
      throw new Error('Application reference not available');
    }

    // Get the sequence tools
    this.sequenceUtils = this.app.sequenceUtils || null;
    if (!this.sequenceUtils) {
      console.warn('⚠️ AnalysisAgent: SequenceUtils not available, some tools will rely on ChatManager fallback');
    }

    console.log(`🔬 AnalysisAgent: Sequence analysis tools initialized`);
  }

  registerToolMapping() {
    // Sequence analysis tools
    this.toolMapping.set('get_sequence', this.getSequence.bind(this));
    this.toolMapping.set('translate_sequence', this.translateDNA.bind(this));
    this.toolMapping.set('translate_dna', this.translateDNA.bind(this));
    this.toolMapping.set('reverse_complement', this.reverseComplement.bind(this));

    // GC content analysis
    this.toolMapping.set('calculate_gc_content', this.calculateGCContent.bind(this));
    this.toolMapping.set('compute_gc', this.computeGC.bind(this));
    this.toolMapping.set('calc_region_gc', this.calcRegionGC.bind(this));

    // Codon usage analysis
    this.toolMapping.set('codon_usage_analysis', this.codonUsageAnalysis.bind(this));
    this.toolMapping.set('analyze_codon_usage', this.analyzeCodonUsage.bind(this));
    this.toolMapping.set('genome_codon_usage_analysis', this.genomeCodonUsageAnalysis.bind(this));

    // Advanced analysis
    this.toolMapping.set('calculate_entropy', this.calculateEntropy.bind(this));
    this.toolMapping.set('calculate_melting_temp', this.calculateMeltingTemp.bind(this));
    this.toolMapping.set('calculate_molecular_weight', this.calculateMolecularWeight.bind(this));

    // Prediction tools
    this.toolMapping.set('predict_promoter', this.predictPromoter.bind(this));
    this.toolMapping.set('predict_rbs', this.predictRBS.bind(this));
    this.toolMapping.set('predict_terminator', this.predictTerminator.bind(this));

    // Region analysis
    this.toolMapping.set('compare_regions', this.compareRegions.bind(this));
    this.toolMapping.set('find_similar_sequences', this.findSimilarSequences.bind(this));

    // Restriction digestion
    this.toolMapping.set('find_restriction_sites', this.findRestrictionSites.bind(this));
    this.toolMapping.set('virtual_digest', this.virtualDigest.bind(this));
    this.toolMapping.set('list_restriction_enzymes', this.listRestrictionEnzymes.bind(this));
    this.toolMapping.set('simulate_gel_electrophoresis', this.simulateGelElectrophoresis.bind(this));
    this.toolMapping.set('list_dna_markers', this.listDnaMarkers.bind(this));
    this.toolMapping.set('get_dna_marker_info', this.getDnaMarkerInfo.bind(this));

    // Sequence motif search
    this.toolMapping.set('search_pattern', this.searchPattern.bind(this));
    this.toolMapping.set('search_sequence_motif', this.searchPattern.bind(this));

    // Primer design
    this.toolMapping.set('calculate_primer_properties', this.calculatePrimerProperties.bind(this));
    this.toolMapping.set('design_primers', this.designPrimers.bind(this));
    this.toolMapping.set('find_primer_binding_sites', this.findPrimerBindingSites.bind(this));
    this.toolMapping.set('check_primer_dimer', this.checkPrimerDimer.bind(this));
    this.toolMapping.set('save_primer', this.addPrimerAnnotation.bind(this));
    this.toolMapping.set('list_primers', this.listPrimerAnnotations.bind(this));
    this.toolMapping.set('delete_primers', this.clearPrimerAnnotations.bind(this));
    // Deprecated aliases
    this.toolMapping.set('add_primer_annotation', this.addPrimerAnnotation.bind(this));
    this.toolMapping.set('list_primer_annotations', this.listPrimerAnnotations.bind(this));
    this.toolMapping.set('clear_primer_annotations', this.clearPrimerAnnotations.bind(this));

    // Molecular cloning closed-loop tools
    this.toolMapping.set('plan_cloning_strategy', p => this._delegateCloning('planCloningStrategy', p));
    this.toolMapping.set('design_cloning_primers', p => this._delegateCloning('designCloningPrimers', p));
    this.toolMapping.set('design_verification_primers', p => this._delegateCloning('designVerificationPrimers', p));
    this.toolMapping.set('simulate_cloning', p => this._delegateCloning('simulateCloning', p));
    this.toolMapping.set('verify_cloning_construct', p => this._delegateCloning('verifyCloningConstruct', p));
    this.toolMapping.set('design_and_verify_cloning', p => this._delegateCloning('designAndVerifyCloning', p));
    this.toolMapping.set('domesticate_sequence', p => this._delegateCloning('domesticateSequence', p));
    this.toolMapping.set('export_cloning_protocol', p => this._delegateCloning('exportCloningProtocol', p));
    this.toolMapping.set('list_cloning_constructs', p => this._delegateCloning('listCloningConstructs', p));
    this.toolMapping.set('get_cloning_construct', p => this._delegateCloning('getCloningConstruct', p));
    this.toolMapping.set('open_construct_in_tab', p => this._delegateCloning('openConstructInTab', p));
    this.toolMapping.set('optimize_pcr_primers', p => this._delegateCloning('optimizePcrPrimers', p));
    this.toolMapping.set('optimize_diagnostic_digest', p => this._delegateCloning('optimizeDiagnosticDigest', p));
    this.toolMapping.set('run_experiment_design_workflow', p => this._delegateCloning('runExperimentDesignWorkflow', p));

    // CDS
    this.toolMapping.set('get_coding_sequence', this.getCodingSequence.bind(this));

    // Upstream/downstream analysis
    this.toolMapping.set('get_upstream_region', this.getUpstreamRegion.bind(this));
    this.toolMapping.set('get_downstream_region', this.getDownstreamRegion.bind(this));

    console.log(`🔬 AnalysisAgent: Registered ${this.toolMapping.size} analysis tools`);
  }

  /**
   * Get a sequence
   */
  async getSequence(parameters, strategy) {
    try {
      if (this.multiAgentSystem?.chatManager?.services?.analysis) {
        const result = await this.multiAgentSystem.chatManager.getSequence(parameters);
        return {
          success: true,
          ...result,
          region: { chromosome: result.chromosome, start: result.start, end: result.end },
        };
      }
      const { chromosome, start, end } = parameters;

      if (!chromosome || start === undefined || end === undefined) {
        throw new Error('Chromosome, start, and end are required');
      }

      if (!this.sequenceUtils) {
        throw new Error('SequenceUtils not available');
      }

      const sequence = await this.sequenceUtils.getSequence(chromosome, start, end);

      return {
        success: true,
        sequence,
        length: sequence.length,
        region: { chromosome, start, end },
      };
    } catch (error) {
      return {
        success: false,
        error: error.message,
      };
    }
  }

  /**
   * Translate a sequence
   */
  async translateSequence(parameters, strategy) {
    try {
      const sequence = parameters.sequence || parameters.dna || parameters.dna_sequence;

      if (!sequence || typeof sequence !== 'string') {
        throw new Error('Sequence is required');
      }

      const { frame, options } = window.UnifiedDNATranslation.translationArgsFromParameters(parameters);
      const protein = window.UnifiedDNATranslation.legacyTranslateDNA(sequence, frame, options);

      return {
        success: true,
        protein,
        frame,
        length: protein.length,
      };
    } catch (error) {
      return {
        success: false,
        error: error.message,
      };
    }
  }

  /**
   * Translate DNA
   */
  async translateDNA(parameters, strategy) {
    try {
      const dna = parameters.dna || parameters.sequence || parameters.dna_sequence;

      if (!dna || typeof dna !== 'string') {
        throw new Error('DNA sequence is required');
      }

      // SequenceUtils.translateDNA(sequence, strand) takes a strand, not a
      // frame; passing a frame there returned an empty protein for frame 0.
      const { frame, options } = window.UnifiedDNATranslation.translationArgsFromParameters(parameters);
      const protein = window.UnifiedDNATranslation.legacyTranslateDNA(dna, frame, options);

      return {
        success: true,
        protein,
        frame,
        length: protein.length,
      };
    } catch (error) {
      return {
        success: false,
        error: error.message,
      };
    }
  }

  /**
   * Reverse complement
   */
  async reverseComplement(parameters, strategy) {
    try {
      const dna = parameters.dna ?? parameters.sequence;

      if (!dna) {
        throw new Error('DNA sequence is required');
      }

      const reverseComp = window.UnifiedSequenceProcessing.reverseComplementForTool(parameters);

      return {
        success: true,
        reverseComplement: reverseComp,
        original: dna,
        length: reverseComp.length,
      };
    } catch (error) {
      return {
        success: false,
        error: error.message,
      };
    }
  }

  /**
   * Calculate GC content
   */
  async calculateGCContent(parameters, strategy) {
    try {
      const { sequence } = parameters;

      if (!sequence) {
        throw new Error('Sequence is required');
      }

      if (!this.sequenceUtils) {
        throw new Error('SequenceUtils not available');
      }

      const gcContent = this.sequenceUtils.calculateGCContent(sequence);

      return {
        success: true,
        gcContent: gcContent,
        sequence: sequence,
        length: sequence.length,
      };
    } catch (error) {
      return {
        success: false,
        error: error.message,
      };
    }
  }

  /**
   * Calculate GC content (alias)
   */
  async computeGC(parameters) {
    const { sequence } = parameters;
    if (typeof sequence !== 'string' || !sequence) return { success: false, error: 'Sequence is required' };
    try {
      return { success: true, ...window.UnifiedSequenceProcessing.composition(sequence), sequence };
    } catch (error) {
      return { success: false, error: error.message };
    }
  }

  /**
   * Calculate GC content for a region
   */
  async calcRegionGC(parameters, strategy) {
    try {
      const analysisService = this.multiAgentSystem?.chatManager?.services?.analysis;
      if (!analysisService || typeof analysisService.calcRegionGc !== 'function') {
        throw new Error('GenomeAnalysisService.calcRegionGc not available');
      }

      return await analysisService.calcRegionGc(parameters);
    } catch (error) {
      return {
        success: false,
        error: error.message,
      };
    }
  }

  /**
   * Codon usage analysis
   */
  async codonUsageAnalysis(parameters, strategy) {
    try {
      const analysisService = this.multiAgentSystem?.chatManager?.services?.analysis;
      if (!analysisService || typeof analysisService.codonUsageAnalysis !== 'function') {
        throw new Error('GenomeAnalysisService.codonUsageAnalysis not available');
      }

      // The registry schema names the sequence `sequence`; `dna` is the legacy spelling.
      const normalized = { ...parameters };
      if (!normalized.sequence && normalized.dna) normalized.sequence = normalized.dna;
      return await analysisService.codonUsageAnalysis(normalized);
    } catch (error) {
      return {
        success: false,
        error: error.message,
      };
    }
  }

  /**
   * Genome-wide codon usage analysis
   */
  async genomeCodonUsageAnalysis(parameters, strategy) {
    try {
      const analysisService = this.multiAgentSystem?.chatManager?.services?.analysis;
      if (!analysisService || typeof analysisService.genomeCodonUsageAnalysis !== 'function') {
        throw new Error('GenomeAnalysisService.genomeCodonUsageAnalysis not available');
      }

      return await analysisService.genomeCodonUsageAnalysis(parameters || {});
    } catch (error) {
      return {
        success: false,
        error: error.message,
      };
    }
  }

  /**
   * Analyze codon usage (alias)
   */
  async analyzeCodonUsage(parameters, strategy) {
    return await this.codonUsageAnalysis(parameters, strategy);
  }

  /**
   * Calculate entropy
   */
  async calculateEntropy(parameters, strategy) {
    try {
      const { sequence } = parameters;

      if (!sequence) {
        throw new Error('Sequence is required');
      }

      const entropy = window.UnifiedSequenceProcessing.calculateEntropy(sequence);

      return {
        success: true,
        entropy,
        sequence: sequence,
        length: sequence.length,
      };
    } catch (error) {
      return {
        success: false,
        error: error.message,
      };
    }
  }

  /**
   * Calculate melting temperature
   */
  async calculateMeltingTemp(parameters, strategy) {
    try {
      const { dna, method = 'wallace' } = parameters;

      if (!dna) {
        throw new Error('DNA sequence is required');
      }

      if (!this.sequenceUtils) {
        throw new Error('SequenceUtils not available');
      }

      const meltingTemp = this.sequenceUtils.calculateMeltingTemp(dna, method);

      return {
        success: true,
        meltingTemp,
        method,
        dna: dna,
        length: dna.length,
      };
    } catch (error) {
      return {
        success: false,
        error: error.message,
      };
    }
  }

  /**
   * Calculate molecular weight
   */
  async calculateMolecularWeight(parameters, strategy) {
    try {
      const seq =
        parameters.sequence ||
        parameters.dna ||
        parameters.protein ||
        parameters.dna_sequence ||
        parameters.protein_sequence;
      const type = parameters.type || 'auto';

      if (!seq) {
        throw new Error('Sequence is required');
      }

      const molecularWeight = window.UnifiedSequenceProcessing.calculateMolecularWeight(seq, type);

      return {
        success: true,
        molecularWeight,
        dna: seq,
        length: seq.length,
      };
    } catch (error) {
      return {
        success: false,
        error: error.message,
      };
    }
  }

  /**
   * Predict promoters
   */
  async predictPromoter(parameters, strategy) {
    try {
      const { seq } = parameters;

      if (!seq) {
        throw new Error('Sequence is required');
      }

      if (!this.sequenceUtils) {
        throw new Error('SequenceUtils not available');
      }

      const promoterScore = this.sequenceUtils.predictPromoter(seq);

      return {
        success: true,
        promoterScore,
        sequence: seq,
        prediction: promoterScore > 0.7 ? 'likely' : promoterScore > 0.4 ? 'possible' : 'unlikely',
      };
    } catch (error) {
      return {
        success: false,
        error: error.message,
      };
    }
  }

  /**
   * Predict ribosome binding sites
   */
  async predictRBS(parameters, strategy) {
    try {
      const { seq } = parameters;

      if (!seq) {
        throw new Error('Sequence is required');
      }

      if (!this.sequenceUtils) {
        throw new Error('SequenceUtils not available');
      }

      const rbsScore = this.sequenceUtils.predictRBS(seq);

      return {
        success: true,
        rbsScore,
        sequence: seq,
        prediction: rbsScore > 0.7 ? 'likely' : rbsScore > 0.4 ? 'possible' : 'unlikely',
      };
    } catch (error) {
      return {
        success: false,
        error: error.message,
      };
    }
  }

  /**
   * Predict terminators
   */
  async predictTerminator(parameters, strategy) {
    try {
      const { seq } = parameters;

      if (!seq) {
        throw new Error('Sequence is required');
      }

      if (!this.sequenceUtils) {
        throw new Error('SequenceUtils not available');
      }

      const terminatorScore = this.sequenceUtils.predictTerminator(seq);

      return {
        success: true,
        terminatorScore,
        sequence: seq,
        prediction: terminatorScore > 0.7 ? 'likely' : terminatorScore > 0.4 ? 'possible' : 'unlikely',
      };
    } catch (error) {
      return {
        success: false,
        error: error.message,
      };
    }
  }

  /**
   * Compare regions
   */
  async compareRegions(parameters, strategy) {
    try {
      const { regions } = parameters;

      if (!regions || !Array.isArray(regions) || regions.length < 2) {
        throw new Error('At least 2 regions are required');
      }

      if (!this.sequenceUtils) {
        throw new Error('SequenceUtils not available');
      }

      const comparisons = [];

      for (let i = 0; i < regions.length; i++) {
        for (let j = i + 1; j < regions.length; j++) {
          const region1 = regions[i];
          const region2 = regions[j];

          const seq1 = await this.sequenceUtils.getSequence(region1.chromosome, region1.start, region1.end);
          const seq2 = await this.sequenceUtils.getSequence(region2.chromosome, region2.start, region2.end);

          const gc1 = this.sequenceUtils.calculateGCContent(seq1);
          const gc2 = this.sequenceUtils.calculateGCContent(seq2);

          comparisons.push({
            region1: region1,
            region2: region2,
            gc1,
            gc2,
            gcDifference: Math.abs(gc1 - gc2),
            length1: seq1.length,
            length2: seq2.length,
          });
        }
      }

      return {
        success: true,
        comparisons,
      };
    } catch (error) {
      return {
        success: false,
        error: error.message,
      };
    }
  }

  /**
   * Find similar sequences
   */
  async findSimilarSequences(parameters, strategy) {
    try {
      const { sequence, threshold = 0.8 } = parameters;

      if (!sequence) {
        throw new Error('Sequence is required');
      }

      const similarSequences = [
        {
          sequence: sequence,
          similarity: 1.0,
          position: { chromosome: 'chr1', start: 1000, end: 1000 + sequence.length },
        },
      ];

      return {
        success: true,
        similarSequences,
        threshold,
        count: similarSequences.length,
      };
    } catch (error) {
      return {
        success: false,
        error: error.message,
      };
    }
  }

  /**
   * Find restriction sites
   */
  async findRestrictionSites(parameters, strategy) {
    try {
      const chatManager = this.multiAgentSystem.chatManager;
      if (chatManager && typeof chatManager.executeToolByName === 'function') {
        return await chatManager.executeToolByName('find_restriction_sites', parameters, { bypassAgent: true });
      }
      throw new Error('ChatManager not available for restriction site analysis');
    } catch (error) {
      return {
        success: false,
        error: error.message,
      };
    }
  }

  async virtualDigest(parameters, strategy) {
    try {
      const chatManager = this.multiAgentSystem.chatManager;
      if (chatManager && typeof chatManager.executeToolByName === 'function') {
        return await chatManager.executeToolByName('virtual_digest', parameters, { bypassAgent: true });
      }
      throw new Error('ChatManager not available for virtual digest');
    } catch (error) {
      return {
        success: false,
        error: error.message,
      };
    }
  }

  async listRestrictionEnzymes(parameters = {}, strategy) {
    try {
      const chatManager = this.multiAgentSystem.chatManager;
      if (chatManager && typeof chatManager.executeToolByName === 'function') {
        return await chatManager.executeToolByName('list_restriction_enzymes', parameters, { bypassAgent: true });
      }
      throw new Error('ChatManager not available for enzyme listing');
    } catch (error) {
      return {
        success: false,
        error: error.message,
      };
    }
  }

  async simulateGelElectrophoresis(parameters, strategy) {
    try {
      const chatManager = this.multiAgentSystem.chatManager;
      if (chatManager && typeof chatManager.executeToolByName === 'function') {
        return await chatManager.executeToolByName('simulate_gel_electrophoresis', parameters, { bypassAgent: true });
      }
      throw new Error('ChatManager not available for gel electrophoresis simulation');
    } catch (error) {
      return {
        success: false,
        error: error.message,
      };
    }
  }

  async listDnaMarkers(parameters = {}, strategy) {
    try {
      const chatManager = this.multiAgentSystem.chatManager;
      if (chatManager && typeof chatManager.executeToolByName === 'function') {
        return await chatManager.executeToolByName('list_dna_markers', parameters, { bypassAgent: true });
      }
      throw new Error('ChatManager not available for DNA marker listing');
    } catch (error) {
      return { success: false, error: error.message };
    }
  }

  async getDnaMarkerInfo(parameters, strategy) {
    try {
      const chatManager = this.multiAgentSystem.chatManager;
      if (chatManager && typeof chatManager.executeToolByName === 'function') {
        return await chatManager.executeToolByName('get_dna_marker_info', parameters, { bypassAgent: true });
      }
      throw new Error('ChatManager not available for DNA marker info');
    } catch (error) {
      return { success: false, error: error.message };
    }
  }

  /**
   * Search sequence motifs (search_sequence_motif / search_pattern)
   */
  async searchPattern(parameters, strategy) {
    try {
      const {
        pattern,
        motif,
        sequence,
        chromosome,
        start,
        end,
        strand = 'both',
        maxMismatches = 0,
        caseSensitive = false,
      } = parameters;

      const motifPattern = motif || pattern;
      const maxMM = maxMismatches ?? 0;

      if (!motifPattern) {
        throw new Error('Pattern/motif is required');
      }

      // If a raw sequence string is provided, search within it directly
      if (this.sequenceUtils && sequence) {
        const matches = this.sequenceUtils.searchPattern(motifPattern, sequence, maxMM);
        return {
          success: true,
          motif: motifPattern,
          matches,
          totalMatches: matches.length,
        };
      }

      // Otherwise delegate to ChatManager.searchMotif which can access genome data
      if (this.chatManager && typeof this.chatManager.searchMotif === 'function') {
        return await this.chatManager.searchMotif({
          pattern: motifPattern,
          chromosome,
          start,
          end,
          strand,
          max_mismatches: maxMM,
          case_sensitive: caseSensitive,
        });
      }

      return {
        success: false,
        error: 'search_sequence_motif requires a sequence string, genome data via ChatManager, or sequenceUtils',
      };
    } catch (error) {
      return { success: false, error: error.message };
    }
  }

  /**
   * Calculate primer properties
   */
  async calculatePrimerProperties(parameters, strategy) {
    try {
      const PrimerDesigner =
        (typeof window !== 'undefined' && window.PrimerDesigner) ||
        (typeof require === 'function' && require('../../../renderer/modules/PrimerDesigner'));
      if (PrimerDesigner) {
        const properties = PrimerDesigner.calculateProperties(parameters.sequence);
        return { success: true, properties };
      }
      if (!parameters.sequence) throw new Error('Primer sequence is required');
      if (this.sequenceUtils?.calculatePrimerProperties) {
        return { success: true, properties: this.sequenceUtils.calculatePrimerProperties(parameters.sequence) };
      }
      throw new Error('No primer calculation engine available');
    } catch (error) {
      return { success: false, error: error.message };
    }
  }

  async designPrimers(parameters, strategy) {
    try {
      const PrimerDesigner =
        (typeof window !== 'undefined' && window.PrimerDesigner) ||
        (typeof require === 'function' && require('../../../renderer/modules/PrimerDesigner'));
      const targetSequence = parameters.targetSequence || parameters.sequence || parameters.targetRegion;
      if (!targetSequence) throw new Error('targetSequence is required');
      if (PrimerDesigner) {
        const toNumber = value => {
          const parsed = Number(value);
          return Number.isFinite(parsed) ? parsed : undefined;
        };
        const exactPrimerLength = toNumber(
          parameters.primerLength ?? parameters.primerLengthBp ?? parameters.primerSize
        );
        const options = {
          targetTm: toNumber(parameters.targetTm) ?? 60.0,
          tmTolerance: toNumber(parameters.tmTolerance),
          minLen:
            toNumber(parameters.minPrimerLength ?? parameters.minLen ?? parameters.minLength) ?? exactPrimerLength,
          maxLen:
            toNumber(parameters.maxPrimerLength ?? parameters.maxLen ?? parameters.maxLength) ?? exactPrimerLength,
          minProductSize: toNumber(parameters.minProductSize) ?? 100,
          maxProductSize: toNumber(parameters.maxProductSize),
          minGcContent: toNumber(parameters.minGcContent ?? parameters.minGc),
          maxGcContent: toNumber(parameters.maxGcContent ?? parameters.maxGc),
          requireGcClamp: typeof parameters.requireGcClamp === 'boolean' ? parameters.requireGcClamp : undefined,
          avoidHairpin: typeof parameters.avoidHairpin === 'boolean' ? parameters.avoidHairpin : undefined,
          requiredAmpliconStart: parameters.requiredAmpliconStart,
          requiredAmpliconEnd: parameters.requiredAmpliconEnd,
        };
        const pair = PrimerDesigner.designPrimerPair(targetSequence, options);
        return { success: true, primers: pair || { note: 'No valid primer pair found' } };
      }
      if (this.sequenceUtils?.designPrimers) {
        return {
          success: true,
          primers: await this.sequenceUtils.designPrimers(targetSequence, parameters.constraints || {}),
        };
      }
      throw new Error('No primer design engine available');
    } catch (error) {
      return { success: false, error: error.message };
    }
  }

  async findPrimerBindingSites(parameters, strategy) {
    try {
      const PrimerDesigner =
        (typeof window !== 'undefined' && window.PrimerDesigner) ||
        (typeof require === 'function' && require('../../../renderer/modules/PrimerDesigner'));
      const primer = parameters.primerSequence || parameters.sequence || parameters.primer;
      let template = parameters.templateSequence;
      if (!primer) throw new Error('primerSequence or sequence is required');
      if (!template && this.chatManager) {
        const state = this.chatManager.getCurrentState();
        if (state && state.currentChromosome) {
          const padding = 5000;
          const chromosomeLength =
            this.app?.currentSequence?.[state.currentChromosome]?.length ||
            this.chatManager.app?.currentSequence?.[state.currentChromosome]?.length ||
            (typeof window !== 'undefined'
              ? window.genomeBrowser?.currentSequence?.[state.currentChromosome]?.length
              : null) ||
            null;
          let seqStart = Math.max(1, (state.viewingRegion?.start || 1) - padding);
          let seqEnd = (state.viewingRegion?.end || seqStart + 10000) + padding;
          if (chromosomeLength) {
            seqStart = Math.min(seqStart, chromosomeLength);
            seqEnd = Math.min(chromosomeLength, seqEnd);
          }
          try {
            const seqData = await this.chatManager.getSequence({
              chromosome: state.currentChromosome,
              start: seqStart,
              end: seqEnd,
            });
            if (seqData && seqData.sequence) {
              template = seqData.sequence;
            }
          } catch (e) {
            console.warn('Failed to auto-retrieve template sequence in AnalysisAgent:', e);
          }
        }
      }
      if (!template) throw new Error('templateSequence is required');
      if (PrimerDesigner) {
        const sites = PrimerDesigner.findBindingSites(
          primer,
          template,
          parameters.maxMismatches !== undefined ? parameters.maxMismatches : 3,
          {
            maxIndels: parameters.maxIndels,
            max3PrimeMismatches: parameters.max3PrimeMismatches,
            minBindingTm: parameters.minBindingTm,
            scoringMode: parameters.scoringMode || 'fast',
            naConcentration: parameters.naConcentration,
            primerConcentration: parameters.primerConcentration,
          }
        );
        return { success: true, sites, count: sites.length };
      }
      if (this.sequenceUtils?.findPrimerBindingSites) {
        const sites = this.sequenceUtils.findPrimerBindingSites(primer, template);
        return { success: true, sites, count: sites.length };
      }
      throw new Error('No primer binding site engine available');
    } catch (error) {
      return { success: false, error: error.message };
    }
  }

  async addPrimerAnnotation(parameters, strategy) {
    try {
      if (this.chatManager && typeof this.chatManager.primerAddAnnotation === 'function') {
        return await this.chatManager.primerAddAnnotation(parameters);
      }
      const { name, chromosome, start, end } = parameters;
      if (!name || !chromosome || !start || !end) {
        throw new Error('name, chromosome, start, and end are required for primer annotation');
      }
      return { success: true, annotation: { name, chromosome, start, end, strand: parameters.strand || '+' } };
    } catch (error) {
      return {
        success: false,
        error: error.message,
        ...(error?.errorCode ? { errorCode: error.errorCode } : {}),
        ...(error?.phase ? { phase: error.phase } : {}),
        ...(error?.sideEffectsOccurred === false ? { sideEffectsOccurred: false } : {}),
      };
    }
  }

  async listPrimerAnnotations(parameters, strategy) {
    try {
      if (this.chatManager?.services?.toolExecution) {
        return await this.chatManager.services.toolExecution.execute('list_primer_annotations', parameters);
      }
      return { success: false, error: 'Primer annotation listing requires ChatBox tool execution' };
    } catch (error) {
      return { success: false, error: error.message };
    }
  }

  async clearPrimerAnnotations(parameters, strategy) {
    try {
      if (this.chatManager?.services?.toolExecution) {
        return await this.chatManager.services.toolExecution.execute('clear_primer_annotations', parameters);
      }
      return { success: false, error: 'Primer annotation clearing requires ChatBox tool execution' };
    } catch (error) {
      return { success: false, error: error.message };
    }
  }

  async checkPrimerDimer(parameters) {
    try {
      const primerService = this.chatManager?.services?.primer || this.multiAgentSystem?.chatManager?.services?.primer;
      if (primerService && typeof primerService.checkPrimerDimer === 'function') {
        return await primerService.checkPrimerDimer(parameters);
      }
      const PrimerDesigner =
        typeof window !== 'undefined' && window.PrimerDesigner
          ? window.PrimerDesigner
          : require('../PrimerDesigner');
      const a = parameters.primer1 || parameters.primer || parameters.sequence;
      const b = parameters.primer2 || a;
      if (!a) throw new Error('primer1 (or sequence) is required');
      const dimer = PrimerDesigner.calculateDimer(a, b);
      const hairpin1 = PrimerDesigner.calculateHairpin(a);
      const hairpin2 = b !== a ? PrimerDesigner.calculateHairpin(b) : null;
      return { success: true, dimer, hairpin1, hairpin2 };
    } catch (error) {
      return { success: false, error: error.message };
    }
  }

  async _delegateCloning(methodName, parameters) {
    try {
      const cloningService =
        this.chatManager?.services?.cloning || this.multiAgentSystem?.chatManager?.services?.cloning;
      if (cloningService && typeof cloningService[methodName] === 'function') {
        return await cloningService[methodName](parameters || {});
      }
      throw new Error(`CloningService.${methodName} is unavailable`);
    } catch (error) {
      return { success: false, error: error.message };
    }
  }

  /**
   * Get the coding sequence
   */
  async getCodingSequence(parameters, strategy) {
    try {
      const { geneName, chromosome, start, end } = parameters;
      const identifier = parameters.identifier ?? parameters.gene_name ?? geneName;
      if (!this.sequenceUtils?.getCodingSequence) {
        if (this.multiAgentSystem?.chatManager?.getCodingSequence && identifier) {
          const result = await this.multiAgentSystem.chatManager.getCodingSequence(parameters);
          return { ...result, cds: result.codingSequence };
        }
        throw new Error('Coding sequence lookup unavailable');
      }
      const cds = await this.sequenceUtils.getCodingSequence(identifier ?? { chromosome, start, end });
      return { success: true, cds };
    } catch (error) {
      return { success: false, error: error.message };
    }
  }

  /**
   * Get the upstream region
   */
  async getUpstreamRegion(parameters, strategy) {
    try {
      const { geneObj, length = 500 } = parameters;

      if (!geneObj) {
        throw new Error('Gene object is required');
      }

      if (!this.sequenceUtils) {
        throw new Error('SequenceUtils not available');
      }

      const upstreamStart = Math.max(0, geneObj.feature.start - length);
      const upstreamEnd = geneObj.feature.start;

      const sequence = await this.sequenceUtils.getSequence(geneObj.chromosome, upstreamStart, upstreamEnd);

      return {
        success: true,
        upstreamSequence: sequence,
        region: {
          chromosome: geneObj.chromosome,
          start: upstreamStart,
          end: upstreamEnd,
        },
        length: sequence.length,
      };
    } catch (error) {
      return {
        success: false,
        error: error.message,
      };
    }
  }

  /**
   * Get the downstream region
   */
  async getDownstreamRegion(parameters, strategy) {
    try {
      const { geneObj, length = 500 } = parameters;

      if (!geneObj) {
        throw new Error('Gene object is required');
      }

      if (!this.sequenceUtils) {
        throw new Error('SequenceUtils not available');
      }

      const downstreamStart = geneObj.feature.end;
      const downstreamEnd = geneObj.feature.end + length;

      const sequence = await this.sequenceUtils.getSequence(geneObj.chromosome, downstreamStart, downstreamEnd);

      return {
        success: true,
        downstreamSequence: sequence,
        region: {
          chromosome: geneObj.chromosome,
          start: downstreamStart,
          end: downstreamEnd,
        },
        length: sequence.length,
      };
    } catch (error) {
      return {
        success: false,
        error: error.message,
      };
    }
  }
}

// Export the agent
window.AnalysisAgent = AnalysisAgent;

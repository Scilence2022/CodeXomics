// @ts-check
/**
 * PrimerService - Primer design and analysis tools extracted from ChatManager
 * Routes directly to PrimerDesigner, bypassing the 15-layer
 * ToolExecutionService → AnalysisAgent → re-entry → executeLocalTool chain.
 *
 * New call path (7 layers):
 *   LLM → sendToLLM → executeToolByName → ToolExecutionService → PrimerService → PrimerDesigner
 *
 * Sequence resolution (geneName/chromosome) is handled here so no
 * ChatManager prototype methods are needed for primer tools.
 */
class PrimerService {
  constructor(app, chatManager) {
    this.app = app;
    this.chatManager = chatManager;
  }

  // --- calculate_primer_properties ---

  async calculatePrimerProperties(params) {
    const Designer = this._getDesigner();
    if (params.fivePrimeTail || params.profile || params.naConcentration !== undefined || params.mgConcentration !== undefined) {
      return Designer.assessPrimerQuality(params.sequence, {
        fivePrimeTail: params.fivePrimeTail || '',
        conditions: {
          naConcentration: params.naConcentration,
          mgConcentration: params.mgConcentration,
          dntpConcentration: params.dntpConcentration,
          primerConcentration: params.primerConcentration,
        },
      });
    }
    return Designer.calculateProperties(params.sequence);
  }

  // --- check_primer_dimer ---

  async checkPrimerDimer(params) {
    const Designer = this._getDesigner();
    const primerA = params.primerA || params.forward || params.sequenceA;
    const primerB = params.primerB || params.reverse || params.sequenceB || primerA;
    if (!primerA) {
      throw new Error('primerA (or forward) sequence is required');
    }
    const conditions = Designer.resolveConditions({
      naConcentration: params.naConcentration,
      mgConcentration: params.mgConcentration,
      dntpConcentration: params.dntpConcentration,
      primerConcentration: params.primerConcentration,
    });
    const heteroDimer = Designer.calculateDimer(primerA, primerB, conditions);
    const qualityA = Designer.assessPrimerQuality(primerA, {
      fivePrimeTail: params.fivePrimeTailA || params.forwardTail || '',
      conditions,
    });
    const qualityB =
      primerB !== primerA
        ? Designer.assessPrimerQuality(primerB, {
            fivePrimeTail: params.fivePrimeTailB || params.reverseTail || '',
            conditions,
          })
        : qualityA;
    return {
      success: true,
      isSelfDimer: primerA === primerB,
      heteroDimer,
      flagged: Boolean(heteroDimer?.flagged),
      involves3Prime: Boolean(heteroDimer?.involves3Prime),
      primerA: qualityA,
      primerB: qualityB,
      conditions,
    };
  }

  // --- design_primers ---

  async _resolvePcrProtocol(params = {}) {
    const protoSvc = this.chatManager?.services?.protocol;
    if (!protoSvc || typeof protoSvc.resolveDesignProtocols !== 'function') return null;
    const turnRefs =
      Array.isArray(params.referencedProtocolIds) && params.referencedProtocolIds.length
        ? params.referencedProtocolIds
        : !this.chatManager?.isBenchmarkMode?.() && Array.isArray(this.chatManager?.activeTurnProtocolReferences)
          ? this.chatManager.activeTurnProtocolReferences
          : null;
    try {
      return await protoSvc.resolveDesignProtocols({
        method: 'pcr',
        partCount: 1,
        protocolPreset: params.protocolPreset || null,
        protocolIds: Array.isArray(params.protocolIds) ? params.protocolIds : null,
        referencedProtocolIds: turnRefs,
        pcrProtocolId: params.pcrProtocolId || null,
        transformationProtocolId: params.transformationProtocolId || null,
      });
    } catch {
      return null;
    }
  }

  _attachProtocolMetadata(pair, resolvedProtocols) {
    if (!pair || !resolvedProtocols?.pcr) return pair;
    const pcrProto = resolvedProtocols.pcr;
    const Evaluator =
      typeof window !== 'undefined' && window.ProtocolRecipeEvaluator
        ? window.ProtocolRecipeEvaluator
        : typeof require === 'function'
          ? require('../../protocol/ProtocolRecipeEvaluator')
          : null;
    const tms = [Number(pair.forward?.tm), Number(pair.reverse?.tm)].filter(v => Number.isFinite(v) && v > 0);
    const recommendedTaC =
      Evaluator && tms.length ? Evaluator.calculateRecommendedTa(tms, pcrProto) : undefined;
    const pcrExplicit = Boolean(resolvedProtocols.explicitSlots?.pcr);
    const pcrSource = resolvedProtocols.sources?.pcr || 'active_preset';
    return {
      ...pair,
      protocolUsed: {
        id: pcrProto.id,
        name: pcrProto.name,
        shortName: pcrProto.shortName || pcrProto.name,
        vendor: pcrProto.vendor,
        catalogNumber: pcrProto.catalogNumber || '',
        source: pcrSource,
        explicit: pcrExplicit,
        ...(recommendedTaC !== undefined ? { recommendedTaC } : {}),
      },
    };
  }

  _attachNameCheckMetadata(pair, params = {}) {
    const manager = this.app?.primerManager;
    if (!pair || !manager || typeof manager.checkPrimerNames !== 'function') return pair;

    const baseName =
      String(params.namePrefix || params.geneName || pair.target?.geneName || pair.target?.chromosome || 'primer')
        .trim()
        .replace(/[^a-zA-Z0-9._-]+/g, '_')
        .replace(/^_+|_+$/g, '') || 'primer';
    const fwdRequested = params.forwardName || `${baseName}_F`;
    const revRequested = params.reverseName || `${baseName}_R`;

    const check = manager.checkPrimerNames([
      { role: 'forward', name: fwdRequested, sequence: pair.forward?.sequence || '' },
      { role: 'reverse', name: revRequested, sequence: pair.reverse?.sequence || '' },
    ]);
    const [fwdInfo, revInfo] = check.items;

    const decorateSide = (side, info) => {
      if (!side || !info) return side;
      const suggestedName = info.sameSequencePrimer ? info.sameSequencePrimer.name : info.name;
      return {
        ...side,
        suggestedName,
        ...(info.sameSequencePrimer ? { existingLibraryMatch: info.sameSequencePrimer } : {}),
        ...(info.conflict
          ? {
              nameConflict: {
                requestedName: info.requestedName,
                conflictingPrimer: info.conflictingPrimer,
                suggestedName: info.name,
              },
            }
          : {}),
      };
    };

    return {
      ...pair,
      forward: decorateSide(pair.forward, fwdInfo),
      reverse: decorateSide(pair.reverse, revInfo),
      primerNameCheck: {
        hasConflicts: check.hasConflicts,
        forward: fwdInfo,
        reverse: revInfo,
      },
    };
  }

  async designPrimers(params) {
    await this._resolveTargetSequence(params);
    const Designer = this._getDesigner();
    const resolvedProtocols = await this._resolvePcrProtocol(params);
    const options = this._getDesignOptions(params, resolvedProtocols?.pcr || null);
    options.preserveCoordinates = Boolean(params.targetMetadata);
    const topN = this._getPositiveInteger(params.topN, 1);
    if (topN > 1 && typeof Designer.designPrimerCandidates === 'function') {
      const candidates = Designer.designPrimerCandidates(params.targetSequence, { ...options, topN });
      if (!candidates.length) {
        return { error: 'Could not find a valid primer pair meeting the criteria in the given sequence' };
      }
      const decorated = candidates.map(pair =>
        params.targetMetadata ? this._decoratePrimerPair(pair, params.targetMetadata) : pair
      );
      return this._attachNameCheckMetadata(
        this._attachProtocolMetadata(
          {
            ...decorated[0],
            candidates: decorated,
          },
          resolvedProtocols
        ),
        params
      );
    }
    const pair = Designer.designPrimerPair(params.targetSequence, options);
    if (!pair) {
      return { error: 'Could not find a valid primer pair meeting the criteria in the given sequence' };
    }
    const result = params.targetMetadata ? this._decoratePrimerPair(pair, params.targetMetadata) : pair;
    return this._attachNameCheckMetadata(this._attachProtocolMetadata(result, resolvedProtocols), params);
  }

  // --- find_primer_binding_sites ---

  async findPrimerBindingSites(params) {
    const primerSeq = params.primerSequence || params.sequence || params.primer;
    if (!primerSeq) {
      throw new Error('primerSequence or sequence parameter is required');
    }
    params.primerSequence = primerSeq;

    await this._resolveTemplateSequence(params);
    const Designer = this._getDesigner();
    const result = {
      queryLength: params.primerSequence.length,
      sites: Designer.findBindingSites(
        params.primerSequence,
        params.templateSequence,
        params.maxMismatches !== undefined ? params.maxMismatches : 3,
        {
          maxIndels: params.maxIndels,
          max3PrimeMismatches: params.max3PrimeMismatches,
          minBindingTm: params.minBindingTm,
          scoringMode: params.scoringMode || 'fast',
          naConcentration: params.naConcentration,
          primerConcentration: params.primerConcentration,
        }
      ),
    };
    const hasGenomicContext = Boolean(params.chromosome || params.sequenceOffset);
    if (result.sites.length > 0) {
      const sequenceOffset = params.sequenceOffset || 1;
      result.sites = result.sites.map(site => {
        const bindingSequence =
          site.strand === '-'
            ? Designer.reverseComplement(site.genomicSequence || site.sequence)
            : site.genomicSequence || site.sequence;
        const mismatches = (site.mismatchDetails || []).map(mismatch => ({
          primerIndex: mismatch.position,
          templateIndex: mismatch.templateIndex,
          primerBase: mismatch.primer,
          genomeBase: mismatch.template ?? bindingSequence[mismatch.position],
          posFrom3Prime: mismatch.posFrom3Prime,
          type: mismatch.type,
        }));
        return {
          ...site,
          chromosome: params.chromosome,
          start: hasGenomicContext ? sequenceOffset + site.start : site.start,
          end: hasGenomicContext ? sequenceOffset + site.end - 1 : site.end,
          bindingSequence,
          mismatches,
        };
      });
    }
    return result;
  }

  // --- save_primer (alias: add_primer_annotation) ---

  async savePrimer(params) {
    if (!params.chromosome || !params.name) {
      throw Object.assign(new Error('Primer name and chromosome are required'), { sideEffectsOccurred: false });
    }
    const start = this._getNumber(params.start);
    const end = this._getNumber(params.end);
    if (!Number.isSafeInteger(start) || start < 1 || !Number.isSafeInteger(end) || end < 1) {
      throw Object.assign(
        new Error(
          'Primer start and end must be 1-based genomic coordinates. For designed primers, use genomicStart and genomicEnd.'
        ),
        { sideEffectsOccurred: false }
      );
    }
    const strand = params.strand === '-' || params.strand === -1 ? -1 : 1;
    const primerSequence = params.sequence || params.primerSequence || params.oligoSequence;
    const onNameConflict = params.onNameConflict === 'error' ? 'error' : 'rename';
    const manager = this._getPrimerManager();
    const saveResult = await manager.addPrimer(
      {
        name: params.name,
        sequence: primerSequence,
        fivePrimeTail: params.fivePrimeTail || '',
        fivePrimePhosphate: params.fivePrimePhosphate === true || params.fivePrimePhosphate === 'true',
        tags: Array.isArray(params.tags) ? params.tags : [],
        description: params.description || `Tm: ${params.tm || '?'}, GC: ${params.gcContent || '?'}%`,
        source: 'chatbox',
        bindingSites: [
          {
            chromosome: params.chromosome,
            start,
            end,
            strand,
            tm: params.tm,
            gcContent: params.gcContent,
            source: 'chatbox',
          },
        ],
      },
      { onNameConflict, returnMeta: true }
    );
    const primer = saveResult?.primer || saveResult;
    const savedName = saveResult?.savedName || primer?.name || params.name;
    const reusedExisting = Boolean(saveResult?.reusedExisting);
    const nameConflictDetected = Boolean(saveResult?.nameConflictDetected);
    const renamedFrom = saveResult?.renamedFrom || null;
    const conflictingPrimer = saveResult?.conflictingPrimer || null;

    let pairRecord = null;
    if (params.pairWith && typeof manager.addPair === 'function') {
      const partner = manager
        .listPrimers()
        .find(item => item.id === params.pairWith || item.name === params.pairWith);
      if (partner) {
        const isReverse = strand === -1;
        pairRecord = await manager.addPair({
          name: params.pairName || `${isReverse ? partner.name : primer.name} / ${isReverse ? primer.name : partner.name}`,
          forwardId: isReverse ? partner.id : primer.id,
          reverseId: isReverse ? primer.id : partner.id,
        });
      }
    }

    this._showPrimerTrack(params.chromosome);
    let message = `Added primer "${savedName}" to the Primers track`;
    if (reusedExisting) {
      message = nameConflictDetected
        ? `Primer name "${params.name}" belonged to a different sequence; reused existing primer "${savedName}" with matching sequence on the Primers track`
        : `Reused existing primer "${savedName}" (matching sequence) on the Primers track`;
    } else if (renamedFrom) {
      message = `Primer name "${renamedFrom}" already existed with a different sequence; saved as "${savedName}" on the Primers track`;
    }

    return {
      success: true,
      primer,
      requestedName: params.name,
      savedName,
      reusedExisting,
      nameConflictDetected,
      ...(renamedFrom ? { renamedFrom } : {}),
      ...(conflictingPrimer ? { conflictingPrimer } : {}),
      ...(pairRecord ? { pair: pairRecord } : {}),
      track: 'primers',
      message,
    };
  }

  async listPrimers(params = {}) {
    const manager = this._getPrimerManager();
    const chromosome =
      params.chromosome || document.getElementById('chromosomeSelect')?.value || this.app?.currentChromosome || null;
    const start = this._getNumber(params.start);
    const end = this._getNumber(params.end);
    const sitesByPrimer = new Map();
    for (const site of manager.getRenderableBindingSites(chromosome)) {
      if ((start !== undefined && site.end < start) || (end !== undefined && site.start > end)) continue;

      if (!sitesByPrimer.has(site.primerId)) sitesByPrimer.set(site.primerId, []);
      sitesByPrimer.get(site.primerId).push({
        id: site.id,
        chromosome: site.chromosome,
        start: site.start,
        end: site.end,
        strand: site.strand,
        origin: site.origin,
        bindingSequence: site.bindingSequence || '',
        mismatches: site.mismatches || [],
      });
    }

    const primers = manager
      .listPrimers()
      .filter(primer => (start === undefined && end === undefined) || sitesByPrimer.has(primer.id))
      .map(({ id, name, sequence, description, tags, fivePrimeTail, fivePrimePhosphate }) => {
        const bindingSites = sitesByPrimer.get(id) || [];
        return {
          id,
          name,
          sequence,
          description,
          tags,
          fivePrimeTail,
          fivePrimePhosphate,
          bindingSiteCount: bindingSites.length,
          bindingSites,
          ...(chromosome && manager.bindingService && sequence
            ? { predictionsCached: Boolean(manager.bindingService.getCachedSites(id, chromosome)) }
            : {}),
        };
      });

    return {
      success: true,
      chromosome,
      count: primers.length,
      primers,
    };
  }

  async deletePrimers(params = {}) {
    const chromosome = params.chromosome;
    const clearAll = params.confirm === true || params.confirm === 'true';
    if (!clearAll) {
      throw Object.assign(new Error('Set confirm=true to delete primers'), { sideEffectsOccurred: false });
    }

    const manager = this._getPrimerManager();
    const removed = await manager.clearPrimers(chromosome);
    this._showPrimerTrack(chromosome);

    return {
      success: true,
      removed,
      chromosome: chromosome || 'all',
      message: `Removed ${removed} primer${removed === 1 ? '' : 's'}`,
    };
  }

  // --- Deprecated tool-name aliases (route old names to the new methods) ---

  async addPrimerAnnotation(params) {
    return this.savePrimer(params);
  }

  async listPrimerAnnotations(params = {}) {
    return this.listPrimers(params);
  }

  async clearPrimerAnnotations(params = {}) {
    return this.deletePrimers(params);
  }

  // --- Private helpers ---

  _getDesigner() {
    if (typeof window !== 'undefined' && window.PrimerDesigner) {
      return window.PrimerDesigner;
    }
    throw new Error('PrimerDesigner is not loaded. Primer tools are unavailable.');
  }

  _getPrimerManager() {
    const manager =
      this.app?.primerManager ||
      this.chatManager?.app?.primerManager ||
      (typeof window !== 'undefined' && window.primerManager);
    if (!manager) {
      throw new Error('PrimerManager is not loaded. Primer persistence is unavailable.');
    }
    return manager;
  }

  _showPrimerTrack(chromosome = null) {
    if (!this.app) return;

    if (this.app.visibleTracks && typeof this.app.visibleTracks.add === 'function') {
      this.app.visibleTracks.add('primers');
    }

    this.app.trackVisibility = this.app.trackVisibility || {};
    this.app.trackVisibility.primers = true;

    const checkbox = typeof document !== 'undefined' ? document.getElementById('trackPrimers') : null;
    if (checkbox && !checkbox.checked) {
      checkbox.checked = true;
    }

    if (typeof this.app.updateTrackVisibilityUI === 'function') {
      this.app.updateTrackVisibilityUI();
    }

    const selectedChr = typeof document !== 'undefined' ? document.getElementById('chromosomeSelect')?.value : null;
    const currentChr = selectedChr || chromosome;
    if (currentChr && this.app.currentSequence?.[currentChr] && typeof this.app.displayGenomeView === 'function') {
      this.app.displayGenomeView(currentChr, this.app.currentSequence[currentChr]);
    }
  }

  _getNumber(value) {
    if (value === undefined || value === null || value === '') return undefined;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }

  async _resolveTargetSequence(params) {
    if (params.targetSequence) return;

    const filePath = params.filePath || params.templateFilePath;
    if (typeof filePath === 'string' && filePath.trim()) {
      const store = this.chatManager?.services?.cloning?.store;
      if (store && typeof store.resolveSequenceRefAsync === 'function') {
        const hasGene = Boolean(params.geneName || (Array.isArray(params.geneNames) && params.geneNames.length));
        const upstreamBp = this._getRequestedUpstreamBp(params);
        const downstreamBp = this._getRequestedDownstreamBp(params);
        const needsFlankingSequence = hasGene && (upstreamBp > 0 || downstreamBp > 0);
        const upstreamPrimerBuffer = this._getNonNegativeInteger(
          params.upstreamPrimerBuffer,
          needsFlankingSequence ? 75 : 0
        );
        const downstreamPrimerBuffer = this._getNonNegativeInteger(
          params.downstreamPrimerBuffer,
          needsFlankingSequence ? 75 : 0
        );
        const totalUpstreamBp = hasGene ? upstreamBp + upstreamPrimerBuffer : 0;
        const totalDownstreamBp = hasGene ? downstreamBp + downstreamPrimerBuffer : 0;
        const ref = {
          filePath: filePath.trim(),
          ...(params.geneName ? { geneName: params.geneName } : {}),
          ...(Array.isArray(params.geneNames) && params.geneNames.length ? { geneNames: params.geneNames } : {}),
          ...(params.start != null ? { start: params.start } : {}),
          ...(params.end != null ? { end: params.end } : {}),
          ...(totalUpstreamBp > 0 ? { upstreamBp: totalUpstreamBp } : {}),
          ...(totalDownstreamBp > 0 ? { downstreamBp: totalDownstreamBp } : {}),
        };
        const resolved = await store.resolveSequenceRefAsync(ref, this.app, { toolName: 'design_primers' });
        if (resolved?.sequence) {
          params.targetSequence = resolved.sequence;
          const regionStart = Number.isFinite(Number(resolved.genomicStart)) ? Number(resolved.genomicStart) : 1;
          const regionEnd = Number.isFinite(Number(resolved.genomicEnd))
            ? Number(resolved.genomicEnd)
            : regionStart + resolved.sequence.length - 1;
          const isReverse = resolved.geneStrand === '-' || resolved.geneStrand === -1;
          const geneStart = Number.isFinite(Number(resolved.geneStart)) ? Number(resolved.geneStart) : undefined;
          const geneEnd = Number.isFinite(Number(resolved.geneEnd)) ? Number(resolved.geneEnd) : undefined;
          let availableUpstreamBp;
          let availableDownstreamBp;
          if (hasGene && geneStart !== undefined && geneEnd !== undefined && this._shouldUseGeneAmpliconContext(params)) {
            const requiredGenomicStart = isReverse
              ? Math.max(regionStart, geneStart - downstreamBp)
              : Math.max(regionStart, geneStart - upstreamBp);
            const requiredGenomicEnd = isReverse
              ? Math.min(regionEnd, geneEnd + upstreamBp)
              : Math.min(regionEnd, geneEnd + downstreamBp);
            params.requiredAmpliconStart = isReverse
              ? Math.max(0, regionEnd - requiredGenomicEnd)
              : Math.max(0, requiredGenomicStart - regionStart);
            params.requiredAmpliconEnd = isReverse
              ? regionEnd - requiredGenomicStart + 1
              : requiredGenomicEnd - regionStart + 1;
            availableUpstreamBp = isReverse
              ? Math.max(0, requiredGenomicEnd - geneEnd)
              : Math.max(0, geneStart - requiredGenomicStart);
            availableDownstreamBp = isReverse
              ? Math.max(0, geneStart - requiredGenomicStart)
              : Math.max(0, requiredGenomicEnd - geneEnd);
          }
          params.targetMetadata = {
            source: hasGene ? 'file_gene' : 'file_region',
            filePath: resolved.sourceFilePath || filePath.trim(),
            chromosome: resolved.chromosome || resolved.name,
            geneName: params.geneName || (Array.isArray(params.geneNames) ? params.geneNames.join('_') : undefined),
            ...(geneStart !== undefined ? { geneStart } : {}),
            ...(geneEnd !== undefined ? { geneEnd } : {}),
            ...(resolved.geneStrand ? { geneStrand: isReverse ? '-' : '+' } : {}),
            regionStart,
            regionEnd,
            inputSequenceOrientation: isReverse ? 'gene-oriented reverse complement' : 'genomic forward strand',
            ...(hasGene && geneStart !== undefined && geneEnd !== undefined
              ? {
                  requestedUpstreamBp: upstreamBp,
                  requestedDownstreamBp: downstreamBp,
                  availableUpstreamBp: availableUpstreamBp ?? 0,
                  availableDownstreamBp: availableDownstreamBp ?? 0,
                  upstreamPrimerBuffer,
                  downstreamPrimerBuffer,
                  requiredAmpliconStart: params.requiredAmpliconStart,
                  requiredAmpliconEnd: params.requiredAmpliconEnd,
                }
              : {}),
          };
          return;
        }
      }
    }

    if (params.geneName) {
      try {
        const genomics = this.chatManager.MicrobeFns || window.MicrobeFns || window.MicrobeGenomicsFunctions;
        if (!genomics || typeof genomics.getCodingSequence !== 'function') {
          throw new Error('MicrobeGenomicsFunctions.getCodingSequence is not available');
        }

        const seqData = await genomics.getCodingSequence(params.geneName);
        if (seqData && seqData.success === false) {
          throw new Error(seqData.message || seqData.error || `Could not find sequence for gene ${params.geneName}`);
        }

        await this._resolveGeneAmpliconSequence(params, seqData);
        return;
      } catch (e) {
        throw new Error(`Failed to lookup sequence for gene ${params.geneName}: ${e.message}`);
      }
    }

    if (params.chromosome && params.start != null && params.end != null) {
      const start = this._getNumber(params.start);
      const end = this._getNumber(params.end);
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start) {
        throw new Error('The primer design region requires 1-based genomic coordinates with start at or before end');
      }
      const seq = await this.chatManager.getSequence({
        chromosome: params.chromosome,
        start,
        end,
      });
      if (seq && seq.sequence) {
        params.targetSequence = seq.sequence;
        params.targetMetadata = {
          source: 'region',
          chromosome: params.chromosome,
          regionStart: start,
          regionEnd: start + seq.sequence.length - 1,
          inputSequenceOrientation: 'genomic forward strand',
        };
        return;
      }
      throw new Error('Failed to retrieve sequence for the specified genomic region');
    }

    throw new Error('targetSequence is required if no geneName or region is specified');
  }

  async _resolveGeneAmpliconSequence(params, seqData) {
    const Designer = this._getDesigner();
    const useAmpliconContext = this._shouldUseGeneAmpliconContext(params);
    const upstreamBp = this._getRequestedUpstreamBp(params);
    const downstreamBp = this._getRequestedDownstreamBp(params);
    const needsFlankingSequence = upstreamBp > 0 || downstreamBp > 0;
    const upstreamPrimerBuffer = this._getNonNegativeInteger(
      params.upstreamPrimerBuffer,
      needsFlankingSequence ? 75 : 0
    );
    const downstreamPrimerBuffer = this._getNonNegativeInteger(
      params.downstreamPrimerBuffer,
      needsFlankingSequence ? 75 : 0
    );

    const chromosome = seqData?.chromosome;
    const geneStart = parseInt(seqData?.start, 10);
    const geneEnd = parseInt(seqData?.end, 10);
    const isReverse = seqData?.strand === '-' || seqData?.strand === -1;

    if (!chromosome || !Number.isFinite(geneStart) || !Number.isFinite(geneEnd)) {
      throw new Error(`Gene ${params.geneName} was found, but chromosome/start/end metadata were unavailable`);
    }

    const chromosomeLength = this._getChromosomeLength(chromosome);
    let regionStart;
    let regionEnd;
    let requiredAmpliconStart;
    let requiredAmpliconEnd;
    let availableUpstreamBp;
    let availableDownstreamBp;

    if (isReverse) {
      const requestedRequiredStart = geneStart - downstreamBp;
      const requestedRequiredEnd = geneEnd + upstreamBp;
      const requiredGenomicStart = Math.max(1, requestedRequiredStart);
      const requiredGenomicEnd = chromosomeLength
        ? Math.min(chromosomeLength, requestedRequiredEnd)
        : requestedRequiredEnd;

      regionStart = Math.max(1, requiredGenomicStart - downstreamPrimerBuffer);
      regionEnd = requiredGenomicEnd + upstreamPrimerBuffer;
      if (chromosomeLength) regionEnd = Math.min(chromosomeLength, regionEnd);

      requiredAmpliconStart = Math.max(0, regionEnd - requiredGenomicEnd);
      requiredAmpliconEnd = regionEnd - requiredGenomicStart + 1;
      availableUpstreamBp = Math.max(0, requiredGenomicEnd - geneEnd);
      availableDownstreamBp = Math.max(0, geneStart - requiredGenomicStart);
    } else {
      const requestedRequiredStart = geneStart - upstreamBp;
      const requestedRequiredEnd = geneEnd + downstreamBp;
      const requiredGenomicStart = Math.max(1, requestedRequiredStart);
      const requiredGenomicEnd = chromosomeLength
        ? Math.min(chromosomeLength, requestedRequiredEnd)
        : requestedRequiredEnd;

      regionStart = Math.max(1, requiredGenomicStart - upstreamPrimerBuffer);
      regionEnd = requiredGenomicEnd + downstreamPrimerBuffer;
      if (chromosomeLength) regionEnd = Math.min(chromosomeLength, regionEnd);

      requiredAmpliconStart = Math.max(0, requiredGenomicStart - regionStart);
      requiredAmpliconEnd = requiredGenomicEnd - regionStart + 1;
      availableUpstreamBp = Math.max(0, geneStart - requiredGenomicStart);
      availableDownstreamBp = Math.max(0, requiredGenomicEnd - geneEnd);
    }

    if (useAmpliconContext) {
      const seq = await this.chatManager.getSequence({ chromosome, start: regionStart, end: regionEnd });
      if (!seq?.sequence) {
        throw new Error(`Failed to retrieve strand-aware amplicon sequence for gene ${params.geneName}`);
      }
      params.targetSequence = isReverse ? Designer.reverseComplement(seq.sequence) : seq.sequence;
      params.requiredAmpliconStart = requiredAmpliconStart;
      params.requiredAmpliconEnd = requiredAmpliconEnd;
    } else {
      params.targetSequence = seqData.dnaSequence || seqData.codingSequence || seqData.sequence;
      if (!params.targetSequence) {
        throw new Error(`Could not find sequence for gene ${params.geneName}`);
      }
    }
    params.targetMetadata = {
      source: 'geneName',
      geneName: seqData.geneName || params.geneName,
      locusTag: seqData.locusTag,
      chromosome,
      geneStart,
      geneEnd,
      geneStrand: isReverse ? '-' : '+',
      inputSequenceOrientation: isReverse ? 'gene-oriented reverse complement' : 'genomic forward strand',
      regionStart,
      regionEnd,
      requestedUpstreamBp: upstreamBp,
      requestedDownstreamBp: downstreamBp,
      availableUpstreamBp,
      availableDownstreamBp,
      upstreamPrimerBuffer,
      downstreamPrimerBuffer,
      requiredAmpliconStart: params.requiredAmpliconStart,
      requiredAmpliconEnd: params.requiredAmpliconEnd,
    };
  }

  async _resolveTemplateSequence(params) {
    if (params.templateSequence) return;

    const store = this.chatManager?.services?.cloning?.store || this.app?.cloningArtifactStore || null;
    const applyResolvedRecord = resolved => {
      const fullSeq = String(resolved?.sequence || '');
      if (!fullSeq) return false;
      const seqLen = fullSeq.length;
      const start = Math.min(seqLen, Math.max(1, this._getPositiveInteger(params.start, 1)));
      const end = Math.min(seqLen, Math.max(start, this._getPositiveInteger(params.end, seqLen)));
      params.templateSequence = fullSeq.slice(start - 1, end);
      params.sequenceOffset = start;
      if (!params.chromosome && resolved.name) {
        params.chromosome = resolved.name;
      }
      return true;
    };

    const filePath = params.filePath || params.templateFilePath;
    if (typeof filePath === 'string' && filePath.trim() && store && typeof store.resolveSequenceRefAsync === 'function') {
      try {
        const resolved = await store.resolveSequenceRefAsync({ filePath: filePath.trim() }, this.app, {
          toolName: 'find_primer_binding_sites',
        });
        if (applyResolvedRecord(resolved)) return;
      } catch (e) {
        throw new Error(`Failed to load file sequence as template: ${e.message}`);
      }
    }

    if (params.constructId && store && typeof store.resolveSequenceRefAsync === 'function') {
      try {
        const resolved = await store.resolveSequenceRefAsync({ constructId: params.constructId }, this.app, {
          toolName: 'find_primer_binding_sites',
        });
        if (applyResolvedRecord(resolved)) return;
      } catch (e) {
        throw new Error(`Failed to load construct sequence as template: ${e.message}`);
      }
    }

    if (params.chromosome) {
      const chromosomeLength = this._getChromosomeLength(params.chromosome);
      let start = Math.max(1, this._getPositiveInteger(params.start, 1));
      let end = this._getPositiveInteger(params.end, chromosomeLength || undefined);
      if (chromosomeLength) {
        start = Math.min(start, chromosomeLength);
        if (end !== undefined) {
          end = Math.min(chromosomeLength, end);
        }
      }
      try {
        const seqData = await this.chatManager.getSequence({
          chromosome: params.chromosome,
          start,
          end,
        });
        if (seqData && seqData.sequence) {
          params.templateSequence = seqData.sequence;
          params.sequenceOffset = start;
          return;
        }
      } catch (e) {
        const cached =
          store && typeof store.findCachedParsedFileByName === 'function'
            ? store.findCachedParsedFileByName(params.chromosome)
            : null;
        if (cached && applyResolvedRecord(cached)) {
          return;
        }
        throw new Error('Failed to load chromosome sequence as template');
      }
    }

    const state = this.chatManager.getCurrentState();
    if (state && state.currentChromosome) {
      const padding = 5000;
      const chromosomeLength = this._getChromosomeLength(state.currentChromosome);
      let seqStart = Math.max(1, (state.viewingRegion?.start || 1) - padding);
      let seqEnd = (state.viewingRegion?.end || seqStart + 10000) + padding;
      if (chromosomeLength) {
        seqStart = Math.min(seqStart, chromosomeLength);
        seqEnd = Math.min(chromosomeLength, seqEnd);
      }
      const seqData = await this.chatManager.getSequence({
        chromosome: state.currentChromosome,
        start: seqStart,
        end: seqEnd,
      });
      if (seqData && seqData.sequence) {
        params.chromosome = state.currentChromosome;
        params.templateSequence = seqData.sequence;
        params.sequenceOffset = seqStart;
        return;
      }
      throw new Error('No template sequence provided and could not retrieve current region automatically');
    }

    throw new Error('templateSequence is required since no genomic region is currently loaded');
  }

  _decoratePrimerPair(pair, metadata) {
    const forwardBinding = this._mapOrientedBindingToGenome(
      pair.forward.bindStart,
      pair.forward.bindEnd,
      metadata,
      'forward'
    );
    const reverseBinding = this._mapOrientedBindingToGenome(
      pair.reverse.bindStart,
      pair.reverse.bindEnd,
      metadata,
      'reverse'
    );

    const productStart = Math.min(forwardBinding.genomicStart, reverseBinding.genomicStart);
    const productEnd = Math.max(forwardBinding.genomicEnd, reverseBinding.genomicEnd);
    const mappedPair = {
      ...pair,
      forward: { ...pair.forward, ...forwardBinding },
      reverse: { ...pair.reverse, ...reverseBinding },
      target: { ...metadata, productStart, productEnd },
    };
    const isGeneTarget =
      metadata.source === 'geneName' ||
      (metadata.source === 'file_gene' && metadata.geneStart != null && metadata.geneEnd != null);
    if (!isGeneTarget) return mappedPair;

    const upstreamIncludedBp =
      metadata.geneStrand === '-'
        ? Math.max(0, productEnd - metadata.geneEnd)
        : Math.max(0, metadata.geneStart - productStart);
    const downstreamIncludedBp =
      metadata.geneStrand === '-'
        ? Math.max(0, metadata.geneStart - productStart)
        : Math.max(0, productEnd - metadata.geneEnd);
    const coversGene = productStart <= metadata.geneStart && productEnd >= metadata.geneEnd;
    const coversRequestedUpstream = upstreamIncludedBp >= metadata.requestedUpstreamBp;
    const coversRequestedDownstream = downstreamIncludedBp >= metadata.requestedDownstreamBp;

    const warnings = [];
    if (metadata.availableUpstreamBp < metadata.requestedUpstreamBp) {
      warnings.push(
        `Only ${metadata.availableUpstreamBp}bp upstream sequence is available before the chromosome boundary; ` +
          `requested ${metadata.requestedUpstreamBp}bp.`
      );
    }
    if (metadata.availableDownstreamBp < metadata.requestedDownstreamBp) {
      warnings.push(
        `Only ${metadata.availableDownstreamBp}bp downstream sequence is available before the chromosome boundary; ` +
          `requested ${metadata.requestedDownstreamBp}bp.`
      );
    }
    if (!coversRequestedUpstream) {
      warnings.push(
        `Primer pair includes ${upstreamIncludedBp}bp upstream of ${metadata.geneName}; ` +
          `requested ${metadata.requestedUpstreamBp}bp.`
      );
    }
    if (!coversRequestedDownstream) {
      warnings.push(
        `Primer pair includes ${downstreamIncludedBp}bp downstream of ${metadata.geneName}; ` +
          `requested ${metadata.requestedDownstreamBp}bp.`
      );
    }
    if (!coversGene) {
      warnings.push('Primer pair does not fully cover the annotated gene interval.');
    }

    Object.assign(mappedPair.target, {
      upstreamIncludedBp,
      downstreamIncludedBp,
      coversRequestedUpstream,
      coversRequestedDownstream,
      coversGene,
    });
    return warnings.length ? { ...mappedPair, warnings } : mappedPair;
  }

  _mapOrientedBindingToGenome(bindStart, bindEnd, metadata, primerType) {
    if (metadata.geneStrand === '-') {
      return {
        genomicStart: metadata.regionEnd - bindEnd + 1,
        genomicEnd: metadata.regionEnd - bindStart,
        strand: primerType === 'forward' ? '-' : '+',
      };
    }

    return {
      genomicStart: metadata.regionStart + bindStart,
      genomicEnd: metadata.regionStart + bindEnd - 1,
      strand: primerType === 'forward' ? '+' : '-',
    };
  }

  _getRequestedUpstreamBp(params) {
    return this._getNonNegativeInteger(
      params.upstreamBp ?? params.upstreamBases ?? params.upstream ?? params.upstreamLength,
      0
    );
  }

  _getRequestedDownstreamBp(params) {
    return this._getNonNegativeInteger(
      params.downstreamBp ?? params.downstreamBases ?? params.downstream ?? params.downstreamLength,
      0
    );
  }

  _shouldUseGeneAmpliconContext(params) {
    return (
      this._getRequestedUpstreamBp(params) > 0 ||
      this._getRequestedDownstreamBp(params) > 0 ||
      params.upstreamPrimerBuffer !== undefined ||
      params.downstreamPrimerBuffer !== undefined
    );
  }

  _getDesignOptions(params, pcrProtocol = null) {
    const protoPrimer = pcrProtocol?.designConstraints?.primer || {};
    const protoSalt = pcrProtocol?.designConstraints?.saltConditions || null;
    const exactPrimerLength = this._getPositiveInteger(
      params.primerLength ?? params.primerLengthBp ?? params.primerSize,
      null
    );
    const defaultMinLen =
      exactPrimerLength || this._getPositiveInteger(protoPrimer.minAnnealingLength, 18);
    const defaultMaxLen =
      exactPrimerLength || this._getPositiveInteger(protoPrimer.maxAnnealingLength, 25);
    const minLen = this._getPositiveInteger(
      params.minPrimerLength ?? params.minLen ?? params.minLength,
      defaultMinLen
    );
    const maxLen = this._getPositiveInteger(
      params.maxPrimerLength ?? params.maxLen ?? params.maxLength,
      Math.max(minLen, defaultMaxLen)
    );
    const defaultTargetTm = this._getNumberOption(protoPrimer.targetTmC, 60.0);
    const conditions = protoSalt
      ? {
          naConcentration: protoSalt.naMolar ?? protoSalt.naConcentration,
          mgConcentration: protoSalt.mgMolar ?? protoSalt.mgConcentration,
          dntpConcentration: protoSalt.dntpMolar ?? protoSalt.dntpConcentration,
          primerConcentration: protoSalt.primerMolar ?? protoSalt.primerConcentration,
        }
      : undefined;

    return {
      targetTm: this._getNumberOption(params.targetTm, defaultTargetTm),
      tmTolerance: this._getNumberOption(params.tmTolerance, 2.0),
      minLen,
      maxLen,
      minProductSize: this._getPositiveInteger(params.minProductSize, 100),
      maxProductSize: this._getPositiveInteger(params.maxProductSize, undefined),
      minGcContent: this._getNumberOption(params.minGcContent ?? params.minGc, undefined),
      maxGcContent: this._getNumberOption(params.maxGcContent ?? params.maxGc, undefined),
      requireGcClamp: typeof params.requireGcClamp === 'boolean' ? params.requireGcClamp : undefined,
      avoidHairpin: typeof params.avoidHairpin === 'boolean' ? params.avoidHairpin : undefined,
      requiredAmpliconStart: params.requiredAmpliconStart,
      requiredAmpliconEnd: params.requiredAmpliconEnd,
      excludeIntervals: Array.isArray(params.excludeIntervals) ? params.excludeIntervals : undefined,
      excludeSequences: Array.isArray(params.excludeSequences) ? params.excludeSequences : undefined,
      searchWindow: this._getPositiveInteger(params.searchWindow, undefined),
      ...(conditions ? { conditions } : {}),
    };
  }

  _getNonNegativeInteger(value, defaultValue) {
    if (value === undefined || value === null || value === '') return defaultValue;
    const parsed = parseInt(value, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }

  _getPositiveInteger(value, defaultValue) {
    if (value === undefined || value === null || value === '') return defaultValue;
    const parsed = parseInt(value, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : defaultValue;
  }

  _getNumberOption(value, defaultValue) {
    if (value === undefined || value === null || value === '') return defaultValue;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : defaultValue;
  }

  _getChromosomeLength(chromosome) {
    const sequenceSources = [
      this.app?.currentSequence,
      this.chatManager?.app?.currentSequence,
      typeof window !== 'undefined' ? window.genomeBrowser?.currentSequence : null,
    ];

    for (const source of sequenceSources) {
      const seq = source?.[chromosome];
      if (typeof seq === 'string') return seq.length;
    }

    return null;
  }
}

if (typeof window !== 'undefined') window.PrimerService = PrimerService;
if (typeof module !== 'undefined' && module.exports) module.exports = PrimerService;

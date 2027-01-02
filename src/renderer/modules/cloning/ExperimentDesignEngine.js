'use strict';

/**
 * ExperimentDesignEngine - Autonomous Experiment Design, Closed-Loop Optimization,
 * Diagnostic Digest Optimization, and End-to-End Execution Pipeline.
 *
 * Unifies molecular cloning, multi-part assembly, site-directed mutagenesis,
 * CRISPR/oligo annealing, closed-loop PCR primer optimization, and diagnostic
 * restriction digest optimization under one deterministic route.
 *
 * All verification and optimization outcomes represent deterministic in-silico
 * computation (evidenceBoundary: 'in_silico_computation'), not physical bench
 * confirmation.
 */
class ExperimentDesignEngine {
  static COMMON_DIAGNOSTIC_ENZYMES = Object.freeze([
    'EcoRI',
    'BamHI',
    'HindIII',
    'XhoI',
    'PstI',
    'KpnI',
    'SacI',
    'SalI',
    'EcoRV',
    'PvuII',
    'NcoI',
    'XbaI',
    'SpeI',
    'NheI',
    'NotI',
    'BglII',
    'ClaI',
    'NdeI',
    'SmaI',
    'ApaI',
    'AgeI',
    'MluI',
    'SphI',
    'ScaI',
    'DraI',
    'AflII',
    'AvrII',
    'StuI',
  ]);

  static EXPERIMENT_TYPES = Object.freeze([
    'cloning',
    'multi_part_cloning',
    'mutagenesis',
    'oligo_annealing',
    'pcr',
    'diagnostic_digest',
  ]);

  static _getDeps() {
    const Cloning =
      typeof window !== 'undefined' && window.CloningOperations
        ? window.CloningOperations
        : require('../CloningOperations');
    const Designer =
      typeof window !== 'undefined' && window.PrimerDesigner
        ? window.PrimerDesigner
        : require('../PrimerDesigner');
    const GelService =
      typeof window !== 'undefined' && window.GelElectrophoresisService
        ? window.GelElectrophoresisService
        : require('../chat/services/GelElectrophoresisService');
    const ProtocolEvaluator =
      typeof window !== 'undefined' && window.ProtocolRecipeEvaluator
        ? window.ProtocolRecipeEvaluator
        : (() => {
            try {
              return require('../protocol/ProtocolRecipeEvaluator');
            } catch {
              return null;
            }
          })();
    return { Cloning, Designer, GelService, ProtocolEvaluator };
  }

  /**
   * Infer or validate the target experiment workflow type from caller parameters.
   */
  static inferExperimentType(params = {}) {
    const requested = typeof params.experimentType === 'string' ? params.experimentType.trim().toLowerCase() : 'auto';
    if (requested && requested !== 'auto') {
      if (!this.EXPERIMENT_TYPES.includes(requested)) {
        throw new Error(
          `Unknown experimentType "${params.experimentType}". Supported types: ${this.EXPERIMENT_TYPES.join(', ')}, auto.`
        );
      }
      return requested;
    }

    const method = typeof params.method === 'string' ? params.method.trim().toLowerCase() : 'auto';
    if (method === 'oligo_annealing' || params.spacerSequence) return 'oligo_annealing';
    if (method === 'mutagenesis' || params.mutationSpec || params.aaMutation) return 'mutagenesis';
    if (Array.isArray(params.parts) && params.parts.length >= 2) return 'multi_part_cloning';

    const hasCloningInputs = Boolean(
      params.vector ||
        params.vectorFilePath ||
        params.vectorChromosome ||
        params.insert ||
        params.insertFilePath ||
        params.insertGeneName ||
        params.insertGeneNames ||
        params.insertSequence
    );
    if (method === 'pcr' || (params.assayType && !hasCloningInputs)) return 'pcr';
    if (hasCloningInputs) return 'cloning';

    const hasDigestInputs = Boolean(
      params.construct ||
        params.constructId ||
        params.reference ||
        params.referenceConstructId ||
        params.referenceFilePath ||
        params.emptyVector ||
        params.candidateEnzymes
    );
    if (hasDigestInputs && !params.geneName && !params.geneNames && !params.targetSequence) {
      return 'diagnostic_digest';
    }

    const hasPcrInputs = Boolean(
      params.geneName ||
        (Array.isArray(params.geneNames) && params.geneNames.length) ||
        params.targetSequence ||
        params.filePath ||
        (params.chromosome && (params.start !== undefined || params.end !== undefined))
    );
    if (hasPcrInputs) return 'pcr';

    if (method && method !== 'auto') return 'cloning';
    throw new Error(
      'Unable to infer experimentType. Provide vector+insert (cloning), parts[] (multi_part_cloning), ' +
        'mutationSpec/aaMutation (mutagenesis), spacerSequence (oligo_annealing), geneName/targetSequence (pcr), ' +
        'or construct/constructId (diagnostic_digest).'
    );
  }

  static _recommendPcrGelConfig(ampliconLengthBp) {
    const len = Number(ampliconLengthBp) || 0;
    const gelPercentage = len > 0 && len < 300 ? 2.0 : len < 800 ? 1.5 : len <= 4000 ? 1.0 : 0.8;
    const ladderType = len > 0 && len <= 1200 ? '100bp' : '1kb';
    return { gelPercentage, ladderType };
  }

  static _evaluatePcrCandidate({
    pair,
    pcrProduct,
    assayType = 'pcr',
    targetTm = 60.0,
    maxTmDifference = 3.0,
    minProductSize = 100,
    maxProductSize = null,
    resolvedProtocols = null,
    strictSpecificity = true,
  }) {
    const len = pcrProduct?.sequence?.length || 0;
    const gcMatches = (pcrProduct?.sequence || '').match(/[GC]/gi) || [];
    const gcPct = len ? Number(((gcMatches.length / len) * 100).toFixed(1)) : 0;
    const offTargets = Array.isArray(pcrProduct?.offTargetAmplicons)
      ? pcrProduct.offTargetAmplicons.length
      : Number(pcrProduct?.offTargetAmplicons) || 0;
    const selfPriming = Array.isArray(pcrProduct?.selfPrimingAmplicons)
      ? pcrProduct.selfPrimingAmplicons.length
      : Number(pcrProduct?.selfPrimingAmplicons) || 0;
    const ampliconCount = Number(pcrProduct?.ampliconCount) || 1;
    const thermo = pcrProduct?.thermodynamics || {};

    const checks = [];
    const diagnostics = [];
    const addDiag = (gate, severity, code, message, repairHint, data = {}) => {
      diagnostics.push({ gate, severity, code, message, repairHint, data });
    };

    // Gate 1: Amplicon size & integrity
    let g1Status = 'pass';
    if (len <= 0) {
      g1Status = 'fail';
      addDiag('G1_amplicon_integrity', 'fail', 'NO_AMPLICON', 'In-silico PCR produced no amplicon.', 'Widen search window or relax primer constraints.');
    } else {
      if (Number.isFinite(minProductSize) && len < minProductSize) {
        g1Status = 'fail';
        addDiag(
          'G1_amplicon_integrity',
          'fail',
          'AMPLICON_TOO_SHORT',
          `Simulated amplicon (${len} bp) is shorter than minProductSize (${minProductSize} bp).`,
          'Exclude pair and enforce minProductSize.'
        );
      }
      if (Number.isFinite(maxProductSize) && maxProductSize > 0 && len > maxProductSize) {
        g1Status = 'fail';
        addDiag(
          'G1_amplicon_integrity',
          'fail',
          'AMPLICON_TOO_LONG',
          `Simulated amplicon (${len} bp) exceeds maxProductSize (${maxProductSize} bp).`,
          'Exclude pair and enforce maxProductSize.'
        );
      }
    }
    checks.push({
      gate: 'G1_amplicon_integrity',
      name: 'Amplicon Size & Sequence Integrity',
      status: g1Status,
      summary: `${len} bp linear amplicon (GC ${gcPct}%, ${(pcrProduct?.features || []).length} preserved feature(s))`,
    });

    // Gate 2: Full-template in-silico PCR specificity
    const specSeverity = strictSpecificity ? 'fail' : 'warn';
    let g2Status = 'pass';
    if (offTargets > 0) {
      g2Status = specSeverity;
      addDiag(
        'G2_pcr_specificity',
        specSeverity,
        'PCR_OFF_TARGET_AMPLICON',
        `In-silico PCR detected ${offTargets} competing off-target amplicon(s) on the template.`,
        'Exclude pair, increase minimum primer length, and shift flanking binding window.',
        { offTargetCount: offTargets }
      );
    }
    if (selfPriming > 0) {
      g2Status = specSeverity;
      addDiag(
        'G2_pcr_specificity',
        specSeverity,
        'PCR_SELF_PRIMING_AMPLICON',
        `In-silico PCR detected ${selfPriming} single-primer self-priming amplicon(s).`,
        'Exclude self-priming primer and relocate binding site.',
        { selfPrimingCount: selfPriming }
      );
    }
    checks.push({
      gate: 'G2_pcr_specificity',
      name: 'In-Silico PCR Specificity',
      status: g2Status,
      summary:
        g2Status === 'pass'
          ? `Unique ${len} bp amplicon (${ampliconCount} product, 0 off-target, 0 self-priming)`
          : `${ampliconCount} product(s): ${offTargets} off-target, ${selfPriming} self-priming amplicon(s)`,
    });

    // Gate 3: Primer thermodynamics, dimers & hairpins
    const fTm = Number(thermo.forwardAnnealTm ?? pair?.forward?.tm);
    const rTm = Number(thermo.reverseAnnealTm ?? pair?.reverse?.tm);
    const tmDiff = Number.isFinite(Number(thermo.tmDifference))
      ? Number(thermo.tmDifference)
      : Number.isFinite(fTm) && Number.isFinite(rTm)
        ? Number(Math.abs(fTm - rTm).toFixed(2))
        : 0;
    const fwdHp = thermo.forwardHairpin || null;
    const revHp = thermo.reverseHairpin || null;
    const hd = thermo.heteroDimer || null;

    let g3Status = 'pass';
    if (tmDiff > maxTmDifference + 2.0) {
      g3Status = 'fail';
      addDiag(
        'G3_primer_thermodynamics',
        'fail',
        'PRIMER_TM_MISMATCH',
        `Forward/reverse Tm difference is ${tmDiff.toFixed(1)} °C (limit ${maxTmDifference.toFixed(1)} °C).`,
        'Tighten Tm tolerance and rebalance primer annealing lengths.'
      );
    } else if (tmDiff > maxTmDifference) {
      g3Status = 'warn';
      addDiag(
        'G3_primer_thermodynamics',
        'warn',
        'PRIMER_TM_MISMATCH',
        `Forward/reverse Tm difference is ${tmDiff.toFixed(1)} °C (preferred ≤ ${maxTmDifference.toFixed(1)} °C).`,
        'Tighten Tm tolerance to balance annealing temperatures.'
      );
    }
    if (hd?.flagged) {
      const sev = hd.involves3Prime ? 'fail' : 'warn';
      if (sev === 'fail') g3Status = 'fail';
      else if (g3Status === 'pass') g3Status = 'warn';
      addDiag(
        'G3_primer_thermodynamics',
        sev,
        'PRIMER_HETERO_DIMER',
        `Predicted hetero-dimer ΔG = ${hd.deltaG} kcal/mol (3'-end involved: ${Boolean(hd.involves3Prime)}).`,
        'Exclude pair and shift binding positions to break 3-prime complementarity.'
      );
    }
    for (const [label, hp] of [
      ['Forward', fwdHp],
      ['Reverse', revHp],
    ]) {
      if (hp?.flagged) {
        const sev = hp.involves3Prime && Number(hp.deltaG) < -4.0 ? 'fail' : 'warn';
        if (sev === 'fail') g3Status = 'fail';
        else if (g3Status === 'pass') g3Status = 'warn';
        addDiag(
          'G3_primer_thermodynamics',
          sev,
          'PRIMER_HAIRPIN_RISK',
          `${label} primer forms a hairpin (ΔG = ${hp.deltaG} kcal/mol, 3'-end: ${Boolean(hp.involves3Prime)}).`,
          'Exclude primer and enforce avoidHairpin in next candidate round.'
        );
      }
    }
    if (assayType === 'qpcr' && (len < 70 || len > 250)) {
      if (g3Status === 'pass') g3Status = 'warn';
      addDiag(
        'G3_primer_thermodynamics',
        'warn',
        'QPCR_AMPLICON_RANGE',
        `qPCR amplicon (${len} bp) is outside the ideal 70–250 bp range.`,
        'Constrain maxProductSize to 200 bp for high qPCR efficiency.'
      );
    }
    checks.push({
      gate: 'G3_primer_thermodynamics',
      name: 'Primer Thermodynamics & Dimer QC',
      status: g3Status,
      summary:
        `F Tm ${Number.isFinite(fTm) ? `${fTm}°C` : '—'}, R Tm ${Number.isFinite(rTm) ? `${rTm}°C` : '—'}, ` +
        `ΔTm ${tmDiff.toFixed(1)}°C${hd?.deltaG != null ? `, hetero-dimer ΔG ${hd.deltaG} kcal/mol` : ''}`,
    });

    // Gate 4: Gel resolvability
    const { gelPercentage, ladderType } = this._recommendPcrGelConfig(len);
    const g4Status = len >= 50 ? 'pass' : 'warn';
    if (g4Status !== 'pass') {
      addDiag(
        'G4_gel_resolvability',
        'warn',
        'GEL_BAND_TOO_SMALL',
        `Expected ${len} bp amplicon is below 50 bp and difficult to resolve on standard agarose.`,
        'Increase minProductSize to ≥ 80 bp.'
      );
    }
    checks.push({
      gate: 'G4_gel_resolvability',
      name: 'Agarose Gel Resolvability',
      status: g4Status,
      summary: `Expected ${len} bp band cleanly resolved on ${gelPercentage}% agarose gel (${ladderType === '100bp' ? '100 bp' : '1 kb'} ladder)`,
    });

    const failCount = diagnostics.filter(d => d.severity === 'fail').length;
    const warnCount = diagnostics.filter(d => d.severity === 'warn').length;
    const passCount = checks.filter(c => c.status === 'pass').length;
    const status = failCount > 0 ? 'fail' : warnCount > 0 ? 'warn' : 'pass';
    const avgTm = Number.isFinite(fTm) && Number.isFinite(rTm) ? (fTm + rTm) / 2 : targetTm;
    const tmTargetErr = Math.abs(avgTm - targetTm);
    const penaltyScore = Number((failCount * 100 + warnCount * 15 + tmDiff * 2 + tmTargetErr).toFixed(2));

    return {
      status,
      passed: failCount === 0,
      passCount,
      warnCount,
      failCount,
      penaltyScore,
      checks,
      diagnostics,
      recommendedGelPercentage: gelPercentage,
      recommendedLadder: ladderType,
      protocolId: resolvedProtocols?.pcr?.id || null,
      verifiedAt: new Date().toISOString(),
    };
  }

  /**
   * Closed-loop autonomous PCR primer design, independent full-template in-silico
   * PCR simulation, 4-gate QC, and iterative diagnostic-driven optimization.
   */
  static optimizePcrPrimers({
    targetSequence,
    targetName = 'target',
    template = null,
    assayType = 'pcr',
    targetTm = null,
    tmTolerance = null,
    maxTmDifference = null,
    minPrimerLength = null,
    maxPrimerLength = null,
    minProductSize = null,
    maxProductSize = null,
    minGcContent = null,
    maxGcContent = null,
    requireGcClamp = null,
    avoidHairpin = null,
    requiredAmpliconStart = null,
    requiredAmpliconEnd = null,
    preserveCoordinates = false,
    searchWindow = null,
    excludeSequences = [],
    protocols = null,
    maxIterations = 5,
    strictSpecificity = true,
  } = {}) {
    const { Cloning, Designer, ProtocolEvaluator } = this._getDeps();
    const cleanTarget = String(targetSequence || '').toUpperCase().replace(/[^ATCGN]/g, '');
    if (cleanTarget.length < 150) {
      throw new Error('Target sequence must be at least 150 bp for closed-loop PCR primer optimization.');
    }

    const effAssay = String(assayType || 'pcr').toLowerCase();
    const pcrDC = protocols?.pcr?.designConstraints || {};
    const hasNum = v => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));

    const baseTargetTm = hasNum(targetTm) ? Number(targetTm) : Number(pcrDC.primer?.targetTmC) || 60.0;
    const effMaxTmDiff = hasNum(maxTmDifference) ? Number(maxTmDifference) : effAssay === 'qpcr' ? 2.0 : 3.0;
    const baseMinLen = hasNum(minPrimerLength) ? Math.floor(Number(minPrimerLength)) : Number(pcrDC.primer?.minAnnealingLength) || 18;
    const baseMaxLen = hasNum(maxPrimerLength)
      ? Math.max(baseMinLen, Math.floor(Number(maxPrimerLength)))
      : Math.max(baseMinLen, Number(pcrDC.primer?.maxAnnealingLength) || 25);
    const effMinProd = hasNum(minProductSize)
      ? Math.floor(Number(minProductSize))
      : effAssay === 'qpcr'
        ? Math.min(cleanTarget.length, 75)
        : Math.min(cleanTarget.length, 100);
    const effMaxProd = hasNum(maxProductSize) && Number(maxProductSize) > 0
      ? Math.floor(Number(maxProductSize))
      : effAssay === 'qpcr'
        ? Math.min(cleanTarget.length, 200)
        : cleanTarget.length;
    const effMinGc = hasNum(minGcContent) ? Number(minGcContent) : effAssay === 'qpcr' ? 45 : undefined;
    const effMaxGc = hasNum(maxGcContent) ? Number(maxGcContent) : effAssay === 'qpcr' ? 55 : undefined;

    const tmConds = pcrDC.tmConditions || {};
    const saltOptions = {
      ...(hasNum(tmConds.naConcentration) ? { naConcentration: Number(tmConds.naConcentration) } : {}),
      ...(hasNum(tmConds.mgConcentration) ? { mgConcentration: Number(tmConds.mgConcentration) } : {}),
      ...(hasNum(tmConds.dntpConcentration) ? { dntpConcentration: Number(tmConds.dntpConcentration) } : {}),
      ...(hasNum(tmConds.primerConcentration) ? { primerConcentration: Number(tmConds.primerConcentration) } : {}),
    };

    const templateCtx = {
      sequence: String(template?.sequence || cleanTarget).toUpperCase(),
      topology: template?.topology || 'linear',
      chromosome: template?.name || targetName,
      features: Array.isArray(template?.features) ? template.features : [],
    };
    const maxSimAmp = Math.max(effMaxProd + 2000, Math.min(templateCtx.sequence.length, 25000));

    const excludedSeqs = new Set(
      (Array.isArray(excludeSequences) ? excludeSequences : [])
        .map(s => String(s || '').toUpperCase().replace(/[^ATCG]/g, ''))
        .filter(Boolean)
    );

    const state = {
      targetTm: baseTargetTm,
      tmTolerance: hasNum(tmTolerance) ? Number(tmTolerance) : effAssay === 'qpcr' ? 1.5 : 2.0,
      minLen: baseMinLen,
      maxLen: baseMaxLen,
      requireGcClamp: typeof requireGcClamp === 'boolean' ? requireGcClamp : null,
      avoidHairpin: typeof avoidHairpin === 'boolean' ? avoidHairpin : true,
      searchWindow: hasNum(searchWindow) ? Math.floor(Number(searchWindow)) : 350,
    };

    const maxIters = Math.max(1, Math.min(10, Math.floor(Number(maxIterations) || 5)));
    const iterations = [];
    let bestOutcome = null;
    let initialPenaltyScore = null;

    for (let iter = 1; iter <= maxIters; iter++) {
      let candidates = [];
      let designError = null;
      try {
        candidates = Designer.designPrimerCandidates(cleanTarget, {
          targetTm: state.targetTm,
          tmTolerance: state.tmTolerance,
          minLen: state.minLen,
          maxLen: state.maxLen,
          minProductSize: effMinProd,
          maxProductSize: effMaxProd,
          ...(effMinGc !== undefined ? { minGcContent: effMinGc } : {}),
          ...(effMaxGc !== undefined ? { maxGcContent: effMaxGc } : {}),
          ...(state.requireGcClamp !== null ? { requireGcClamp: state.requireGcClamp } : {}),
          ...(state.avoidHairpin !== null ? { avoidHairpin: state.avoidHairpin } : {}),
          ...(Number.isFinite(requiredAmpliconStart) ? { requiredAmpliconStart } : {}),
          ...(Number.isFinite(requiredAmpliconEnd) ? { requiredAmpliconEnd } : {}),
          preserveCoordinates: Boolean(preserveCoordinates),
          searchWindow: state.searchWindow,
          excludeSequences: [...excludedSeqs],
          topN: 12,
          ...saltOptions,
        });
      } catch (err) {
        designError = err.message;
      }

      let roundBest = null;
      let testedCount = 0;

      for (const pair of candidates) {
        if (!pair?.forward?.sequence || !pair?.reverse?.sequence) continue;
        testedCount += 1;
        let pcrProduct;
        try {
          pcrProduct = Cloning.pcr(
            {
              forward: pair.forward.sequence,
              reverse: pair.reverse.sequence,
              maxAmpliconLength: maxSimAmp,
            },
            templateCtx
          );
        } catch {
          continue;
        }
        const verification = this._evaluatePcrCandidate({
          pair,
          pcrProduct,
          assayType: effAssay,
          targetTm: baseTargetTm,
          maxTmDifference: effMaxTmDiff,
          minProductSize: effMinProd,
          maxProductSize: hasNum(maxProductSize) && Number(maxProductSize) > 0 ? effMaxProd : null,
          resolvedProtocols: protocols,
          strictSpecificity,
        });
        const candidateOutcome = { pair, pcrProduct, verification };
        if (!roundBest || verification.penaltyScore < roundBest.verification.penaltyScore) {
          roundBest = candidateOutcome;
        }
        if (verification.failCount === 0 && verification.warnCount === 0) break;
      }

      if (roundBest) {
        if (initialPenaltyScore === null) {
          initialPenaltyScore = roundBest.verification.penaltyScore;
        }
        if (!bestOutcome || roundBest.verification.penaltyScore < bestOutcome.verification.penaltyScore) {
          bestOutcome = roundBest;
        }
      }

      const diagCodes = roundBest ? roundBest.verification.diagnostics.map(d => d.code) : [];
      const iterRecord = {
        iteration: iter,
        candidateCount: candidates.length,
        testedCount,
        status: roundBest ? roundBest.verification.status : 'fail',
        failCount: roundBest ? roundBest.verification.failCount : 1,
        warnCount: roundBest ? roundBest.verification.warnCount : 0,
        penaltyScore: roundBest ? roundBest.verification.penaltyScore : 999,
        ampliconLength: roundBest?.pcrProduct?.sequence?.length || null,
        tmDifference: roundBest?.pcrProduct?.thermodynamics?.tmDifference ?? roundBest?.pair?.tmDifference ?? null,
        diagnostics: diagCodes,
        paramsSnapshot: {
          targetTm: state.targetTm,
          tmTolerance: state.tmTolerance,
          minLen: state.minLen,
          maxLen: state.maxLen,
          searchWindow: state.searchWindow,
        },
        repairAction: null,
        ...(designError ? { error: designError } : {}),
      };

      // Stop immediately when all 4 gates pass with zero warnings
      if (roundBest && roundBest.verification.failCount === 0 && roundBest.verification.warnCount === 0) {
        iterRecord.repairAction = 'converged_clean';
        iterations.push(iterRecord);
        break;
      }

      if (iter >= maxIters) {
        iterRecord.repairAction = 'max_iterations_reached';
        iterations.push(iterRecord);
        break;
      }

      // Apply structured diagnostic-driven refinement for the next iteration
      const actions = [];
      if (roundBest) {
        excludedSeqs.add(roundBest.pair.forward.sequence.toUpperCase());
        excludedSeqs.add(roundBest.pair.reverse.sequence.toUpperCase());
        actions.push('exclude_suboptimal_pair');
      }

      if (!roundBest) {
        state.tmTolerance = Math.min(6.0, Number((state.tmTolerance + 1.5).toFixed(1)));
        state.requireGcClamp = false;
        state.searchWindow = Math.min(cleanTarget.length, state.searchWindow + 120);
        actions.push(`relax_tolerance(${state.tmTolerance}C)`, `widen_window(${state.searchWindow}bp)`);
      } else {
        if (diagCodes.includes('PCR_OFF_TARGET_AMPLICON') || diagCodes.includes('PCR_SELF_PRIMING_AMPLICON')) {
          state.minLen = Math.min(28, state.minLen + 2);
          state.maxLen = Math.min(32, Math.max(state.maxLen + 2, state.minLen + 4));
          state.searchWindow = Math.min(cleanTarget.length, state.searchWindow + 80);
          actions.push(`lengthen_primers(${state.minLen}-${state.maxLen}nt)`, `widen_window(${state.searchWindow}bp)`);
        }
        if (diagCodes.includes('PRIMER_HETERO_DIMER') || diagCodes.includes('PRIMER_HAIRPIN_RISK')) {
          state.avoidHairpin = true;
          const delta = iter % 2 === 1 ? 1.5 : -1.5;
          state.targetTm = Math.max(55, Math.min(68, Number((state.targetTm + delta).toFixed(1))));
          state.searchWindow = Math.min(cleanTarget.length, state.searchWindow + 60);
          actions.push(`shift_target_tm(${state.targetTm}C)`);
        }
        if (diagCodes.includes('PRIMER_TM_MISMATCH')) {
          state.tmTolerance = Math.max(1.0, Number((state.tmTolerance - 0.5).toFixed(1)));
          state.maxLen = Math.min(30, state.maxLen + 2);
          actions.push(`tighten_tm_tolerance(${state.tmTolerance}C)`);
        }
        if (!actions.length || actions.length === 1) {
          state.searchWindow = Math.min(cleanTarget.length, state.searchWindow + 60);
          actions.push(`explore_alt_window(${state.searchWindow}bp)`);
        }
      }

      iterRecord.repairAction = actions.join(' + ');
      iterations.push(iterRecord);
    }

    if (!bestOutcome) {
      return {
        success: false,
        status: 'fail',
        assayType: effAssay,
        repaired: false,
        totalIterations: iterations.length,
        initialPenaltyScore,
        finalPenaltyScore: null,
        improvementDelta: 0,
        iterations,
        pair: null,
        pcrProduct: null,
        verification: {
          status: 'fail',
          passed: false,
          passCount: 0,
          warnCount: 0,
          failCount: 1,
          penaltyScore: 100,
          checks: [],
          diagnostics: [
            {
              gate: 'G1_amplicon_integrity',
              severity: 'fail',
              code: 'NO_VALID_PRIMER_CANDIDATES',
              message: 'Could not find a valid PCR primer pair meeting constraints across all optimization rounds.',
              repairHint: 'Relax GC content, Tm tolerance, or product size range.',
            },
          ],
        },
        recommendedTaC: null,
        recommendedGelPercentage: 1.0,
        recommendedLadder: '1kb',
      };
    }

    const fwdTm = Number(bestOutcome.pcrProduct.thermodynamics?.forwardAnnealTm ?? bestOutcome.pair.forward.tm);
    const revTm = Number(bestOutcome.pcrProduct.thermodynamics?.reverseAnnealTm ?? bestOutcome.pair.reverse.tm);
    const tms = [fwdTm, revTm].filter(v => Number.isFinite(v) && v > 0);
    const recommendedTaC =
      protocols?.pcr && ProtocolEvaluator && tms.length
        ? ProtocolEvaluator.calculateRecommendedTa(tms, protocols.pcr)
        : bestOutcome.pcrProduct.thermodynamics?.recommendedTa ?? null;

    const finalPenaltyScore = bestOutcome.verification.penaltyScore;
    const improvementDelta =
      initialPenaltyScore !== null ? Number((initialPenaltyScore - finalPenaltyScore).toFixed(2)) : 0;
    const repaired = iterations.length > 1 && (improvementDelta > 0 || bestOutcome.verification.passed);

    return {
      success: bestOutcome.verification.passed,
      status: bestOutcome.verification.status,
      assayType: effAssay,
      repaired,
      totalIterations: iterations.length,
      initialPenaltyScore,
      finalPenaltyScore,
      improvementDelta,
      iterations,
      pair: bestOutcome.pair,
      pcrProduct: bestOutcome.pcrProduct,
      verification: bestOutcome.verification,
      recommendedTaC,
      recommendedGelPercentage: bestOutcome.verification.recommendedGelPercentage,
      recommendedLadder: bestOutcome.verification.recommendedLadder,
    };
  }

  /**
   * Autonomous multi-enzyme & multi-gel diagnostic restriction digest optimizer.
   * Profiles single and double restriction digests across agarose concentrations
   * to maximize intra-lane band separation and inter-lane discrimination
   * (construct vs empty vector/reference and optionally inverted orientation).
   */
  static optimizeDiagnosticDigest({
    construct,
    reference = null,
    checkInvertedOrientation = true,
    candidateEnzymes = null,
    maxEnzymes = 2,
    gelPercentages = [0.8, 1.0, 1.2, 1.5, 2.0],
    minBandSizeBp = 150,
    maxBands = 6,
    topN = 5,
    database = null,
  } = {}) {
    const { Cloning, GelService } = this._getDeps();
    const constructSeq = Cloning.cleanSequence(construct?.sequence || construct, 'Construct');
    const constructTopology = construct?.topology || 'circular';
    const constructName = construct?.name || 'Construct';
    const refSeq = reference?.sequence ? Cloning.cleanSequence(reference.sequence, 'Reference') : null;
    const refTopology = reference?.topology || constructTopology;
    const refName = reference?.name || 'Empty Vector / Reference';

    // Construct an inverted-insert control when insertInterval is available
    let invertedSeq = null;
    const iv = construct?.insertInterval;
    if (
      checkInvertedOrientation &&
      iv &&
      Number.isFinite(Number(iv.start)) &&
      Number.isFinite(Number(iv.end)) &&
      Number(iv.start) >= 1 &&
      Number(iv.end) <= constructSeq.length &&
      Number(iv.end) > Number(iv.start) + 20
    ) {
      const s = Math.floor(Number(iv.start)) - 1;
      const e = Math.floor(Number(iv.end));
      const insertSub = constructSeq.slice(s, e);
      invertedSeq = constructSeq.slice(0, s) + Cloning.reverseComplement(insertSub) + constructSeq.slice(e);
      if (invertedSeq === constructSeq) invertedSeq = null;
    }

    const db = database || Cloning.enzymeDatabase();
    const gelService = new GelService(null, null);
    const pool =
      Array.isArray(candidateEnzymes) && candidateEnzymes.length > 0
        ? [...new Set(candidateEnzymes.map(e => String(e || '').trim()).filter(Boolean))]
        : [...this.COMMON_DIAGNOSTIC_ENZYMES];

    // Profile single enzymes first to prune non-cutters and over-cutters
    const singleProfiles = [];
    for (const enzyme of pool) {
      let cDigest;
      try {
        cDigest = Cloning.digest(constructSeq, [enzyme], {
          topology: constructTopology,
          database: db,
          allowNoCuts: true,
        });
      } catch {
        continue;
      }
      const cutCount = cDigest.events.length;
      if (cutCount === 0 || cutCount > maxBands) continue;
      const cutsInInsert = iv
        ? cDigest.events.some(ev => ev.position >= iv.start && ev.position <= iv.end)
        : false;
      singleProfiles.push({ enzyme, cutCount, cutsInInsert });
    }

    const candidateSets = singleProfiles.map(p => [p.enzyme]);
    const effMaxEnzymes = Math.max(1, Math.min(2, Math.floor(Number(maxEnzymes) || 2)));
    if (effMaxEnzymes >= 2 && singleProfiles.length >= 2) {
      // Prioritize insert-cutting + low-copy backbone cutters for double digests
      const prioritized = [...singleProfiles]
        .sort((a, b) => Number(b.cutsInInsert) - Number(a.cutsInInsert) || a.cutCount - b.cutCount)
        .slice(0, 14);
      for (let i = 0; i < prioritized.length; i++) {
        for (let j = i + 1; j < prioritized.length; j++) {
          if (prioritized[i].cutCount + prioritized[j].cutCount <= maxBands) {
            candidateSets.push([prioritized[i].enzyme, prioritized[j].enzyme]);
          }
        }
      }
    }

    const gelPcts = (Array.isArray(gelPercentages) && gelPercentages.length ? gelPercentages : [0.8, 1.0, 1.2, 1.5, 2.0])
      .map(Number)
      .filter(v => Number.isFinite(v) && v >= 0.5 && v <= 3.0);

    const evaluateSet = enzymes => {
      let cDigest;
      try {
        cDigest = Cloning.digest(constructSeq, enzymes, {
          topology: constructTopology,
          database: db,
          allowNoCuts: true,
        });
      } catch {
        return null;
      }
      if (cDigest.events.length === 0 || cDigest.events.length > maxBands) return null;
      const cSizes = cDigest.fragments.map(f => f.top.length).sort((a, b) => b - a);
      const minBand = Math.min(...cSizes);

      let refSizes = null;
      if (refSeq) {
        const rDigest = Cloning.digest(refSeq, enzymes, {
          topology: refTopology,
          database: db,
          allowNoCuts: true,
        });
        refSizes = rDigest.fragments.map(f => f.top.length).sort((a, b) => b - a);
      }

      let invSizes = null;
      if (invertedSeq) {
        const iDigest = Cloning.digest(invertedSeq, enzymes, {
          topology: constructTopology,
          database: db,
          allowNoCuts: true,
        });
        invSizes = iDigest.fragments.map(f => f.top.length).sort((a, b) => b - a);
      }

      let bestForEnzymes = null;
      for (const gelPct of gelPcts) {
        const gelConfig = gelService._getGelConfig(gelPct);
        const cBands = gelService._calculateBands(cSizes, gelConfig, { topology: 'linear' });
        const res = gelService._analyzeLaneResolution(cBands, gelConfig);

        let distinguishesRef = true;
        if (refSizes) {
          const rBands = gelService._calculateBands(refSizes, gelConfig, { topology: 'linear' });
          const comp = gelService._compareLanes([
            { label: constructName, bands: cBands },
            { label: refName, bands: rBands },
          ]);
          distinguishesRef = Boolean(comp[0]?.distinguishable);
        }

        let distinguishesOrientation = null;
        if (invSizes) {
          const iBands = gelService._calculateBands(invSizes, gelConfig, { topology: 'linear' });
          const compInv = gelService._compareLanes([
            { label: constructName, bands: cBands },
            { label: 'Inverted', bands: iBands },
          ]);
          distinguishesOrientation = Boolean(compInv[0]?.distinguishable);
        }

        // Compute minimum normalized band-position spacing bonus (rewards sharper visual separation)
        let minMigGap = 1.0;
        const sortedPositions = cBands
          .map(b => Number(b.normalizedPosition))
          .filter(Number.isFinite)
          .sort((a, b) => a - b);
        if (sortedPositions.length >= 2) {
          for (let k = 1; k < sortedPositions.length; k++) {
            minMigGap = Math.min(minMigGap, sortedPositions[k] - sortedPositions[k - 1]);
          }
        } else {
          minMigGap = 0;
        }

        const score = Number(
          (
            (res.resolvable ? 50 : 0) +
            (res.inEffectiveRange ? 20 : 0) +
            (refSizes ? (distinguishesRef ? 40 : -20) : 20) +
            (distinguishesOrientation === true ? 25 : 0) +
            (cSizes.length >= 2 && cSizes.length <= 4 ? 15 : 5) +
            (minBand >= minBandSizeBp ? 10 : -10) -
            (enzymes.length - 1) * 4 +
            Math.min(10, minMigGap * 40)
          ).toFixed(2)
        );

        const maxFrag = Math.max(...cSizes, ...(refSizes || [0]), ...(invSizes || [0]));
        const ladderType = maxFrag <= 1200 ? '100bp' : '1kb';

        if (!bestForEnzymes || score > bestForEnzymes.score) {
          bestForEnzymes = {
            enzymes,
            gelPercentage: gelPct,
            ladderType,
            constructBandsBp: cSizes,
            emptyVectorBandsBp: refSizes,
            referenceBandsBp: refSizes,
            invertedBandsBp: invSizes,
            resolvable: Boolean(res.resolvable),
            inEffectiveRange: Boolean(res.inEffectiveRange),
            distinguishesFromEmptyVector: distinguishesRef,
            distinguishesFromReference: distinguishesRef,
            distinguishesOrientation,
            minBandSizeBp: minBand,
            score,
          };
        }
      }
      return bestForEnzymes;
    };

    const ranked = [];
    for (const set of candidateSets) {
      const evaluated = evaluateSet(set);
      if (evaluated) ranked.push(evaluated);
    }
    ranked.sort((a, b) => b.score - a.score || a.enzymes.length - b.enzymes.length);

    const limit = Math.max(1, Math.min(20, Math.floor(Number(topN) || 5)));
    const topOptions = ranked.slice(0, limit);
    const recommended = topOptions[0] || null;

    const lanes = recommended
      ? [
          {
            label: `${constructName} (${recommended.enzymes.join('+')})`,
            fragments: recommended.constructBandsBp,
            topology: 'linear',
          },
          ...(recommended.referenceBandsBp
            ? [
                {
                  label: `${refName} (${recommended.enzymes.join('+')})`,
                  fragments: recommended.referenceBandsBp,
                  topology: 'linear',
                },
              ]
            : []),
          ...(recommended.invertedBandsBp && recommended.distinguishesOrientation
            ? [
                {
                  label: `${constructName} Inverted (${recommended.enzymes.join('+')})`,
                  fragments: recommended.invertedBandsBp,
                  topology: 'linear',
                },
              ]
            : []),
        ]
      : [];

    return {
      success: Boolean(recommended),
      constructName,
      referenceName: refSeq ? refName : null,
      checkedInvertedOrientation: Boolean(invertedSeq),
      evaluatedCombinations: candidateSets.length,
      recommended,
      topOptions,
      lanes,
    };
  }

  /**
   * Unified Autonomous Experiment Design, Closed-Loop Optimization & Execution Route.
   *
   * Executes:
   *   1. Plan & Protocol Resolution (honoring turn `@` references without mutating presets)
   *   2. Autonomous Design & Closed-Loop Optimization (Cloning / Multi-part / SDM / Oligo / PCR / Digest)
   *   3. Diagnostic Digest & Gel-Resolution Optimization
   *   4. Deliverable Execution (Multi-Lane Gel -> Construct/Amplicon Tab -> Primer Saving ->
   *      Markdown Experimental Design Report + Gel SVG + Oligo CSV -> Optional Additive Project Sync)
   */
  static async runWorkflow(cloningService, params = {}) {
    if (!cloningService) {
      throw new Error('CloningService instance is required to run an experiment design workflow.');
    }

    const startedAt = Date.now();
    const workflowId = `wf_design_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    const experimentType = this.inferExperimentType(params);
    const chat = cloningService.chatManager || null;
    const executionRoute =
      !chat || chat.hasAutonomousDesignRoute?.() || chat.hasFullChatAccess?.()
        ? 'autonomous_review_free'
        : 'standard';

    const stages = [];
    const runStage = async (stage, fn) => {
      const t0 = Date.now();
      try {
        const res = await fn();
        stages.push({
          stage,
          status: res?.skipped ? 'skipped' : 'completed',
          durationMs: Date.now() - t0,
          summary: res?.summary || `${stage} completed`,
        });
        return res;
      } catch (error) {
        stages.push({
          stage,
          status: 'failed',
          durationMs: Date.now() - t0,
          summary: error.message,
        });
        throw error;
      }
    };

    const executeGel = params.executeGel !== false;
    const executeOpenTab = params.executeOpenTab !== false;
    const executeSavePrimers = params.executeSavePrimers !== false;
    const executeExportReport = params.executeExportReport !== false;
    const optimizeDigest = params.optimizeDiagnosticDigest !== false;
    const recordToProject = params.recordToProject === true;

    let designOutcome = null;
    let constructId = null;
    let constructRecord = null;
    let vectorResolved = null;
    let diagnosticDigest = null;
    let optimization = null;
    const deliverables = {
      gelSimulation: null,
      constructTab: null,
      savedPrimers: [],
      report: null,
      projectRecord: null,
    };

    // Stage 1: Planning & Protocol Resolution
    let strategyPlan = null;
    await runStage('plan', async () => {
      if (experimentType === 'cloning') {
        try {
          strategyPlan = await cloningService.planCloningStrategy(params);
          return {
            summary: `Planned ${experimentType}: recommended ${strategyPlan?.recommended?.method || 'auto'}`,
          };
        } catch {
          return { summary: `Direct planning for ${experimentType}` };
        }
      }
      return { summary: `Routed workflow to ${experimentType} (${executionRoute})` };
    });

    // Stage 2: Autonomous Design & Closed-Loop Optimization
    await runStage('design_and_optimize', async () => {
      if (['cloning', 'multi_part_cloning', 'mutagenesis', 'oligo_annealing'].includes(experimentType)) {
        const methodParam =
          experimentType === 'mutagenesis'
            ? 'mutagenesis'
            : experimentType === 'oligo_annealing'
              ? 'oligo_annealing'
              : params.method || 'auto';
        designOutcome = await cloningService.designAndVerifyCloning({
          ...params,
          method: methodParam,
        });
        constructId = designOutcome.constructId || null;
        constructRecord = constructId ? cloningService.store.get(constructId) : null;
        if (params.vector || params.vectorFilePath || params.vectorChromosome) {
          try {
            const vRef =
              params.vector ||
              (params.vectorFilePath
                ? { filePath: params.vectorFilePath }
                : { chromosome: params.vectorChromosome });
            vectorResolved = await cloningService._resolveRef(vRef, 'vector', 'run_experiment_design_workflow');
          } catch {
            vectorResolved = null;
          }
        }
        const iters = Array.isArray(designOutcome.iterations) ? designOutcome.iterations : [];
        optimization = {
          engine: 'ClosedLoopRefiner',
          totalIterations: designOutcome.totalIterations ?? iters.length,
          repaired: Boolean(designOutcome.repaired),
          strategyEscalated: Boolean(designOutcome.strategyEscalated),
          escalationReason: designOutcome.escalationReason || null,
          actionsTaken: iters.map(i => i.repairAction || i.action).filter(Boolean),
        };
        return {
          summary: `${designOutcome.method || experimentType}: ${designOutcome.status} (${optimization.totalIterations} iteration(s)${optimization.repaired ? ', auto-repaired' : ''})`,
        };
      }

      if (experimentType === 'pcr') {
        designOutcome = await cloningService.optimizePcrPrimers(params);
        constructId = designOutcome.constructId || null;
        constructRecord = constructId ? cloningService.store.get(constructId) : null;
        const iters = Array.isArray(designOutcome.iterations) ? designOutcome.iterations : [];
        optimization = {
          engine: 'PcrClosedLoopOptimizer',
          totalIterations: designOutcome.totalIterations ?? iters.length,
          repaired: Boolean(designOutcome.repaired),
          initialPenaltyScore: designOutcome.initialPenaltyScore ?? null,
          finalPenaltyScore: designOutcome.finalPenaltyScore ?? null,
          improvementDelta: designOutcome.improvementDelta ?? 0,
          actionsTaken: iters.map(i => i.repairAction).filter(Boolean),
        };
        return {
          summary: `PCR closed-loop optimization: ${designOutcome.status} (${designOutcome.constructLength || 0} bp, ${optimization.totalIterations} iteration(s))`,
        };
      }

      if (experimentType === 'diagnostic_digest') {
        designOutcome = await cloningService.optimizeDiagnosticDigest(params);
        diagnosticDigest = designOutcome.recommended || null;
        optimization = {
          engine: 'DiagnosticDigestOptimizer',
          evaluatedCombinations: designOutcome.evaluatedCombinations || 0,
          repaired: false,
          totalIterations: 1,
          actionsTaken: diagnosticDigest
            ? [`selected_${diagnosticDigest.enzymes.join('+')}_at_${diagnosticDigest.gelPercentage}%_gel`]
            : [],
        };
        return {
          summary: diagnosticDigest
            ? `Optimized diagnostic digest: ${diagnosticDigest.enzymes.join('+')} on ${diagnosticDigest.gelPercentage}% gel (score ${diagnosticDigest.score})`
            : 'No resolvable diagnostic restriction enzyme found',
        };
      }

      throw new Error(`Unsupported experimentType: ${experimentType}`);
    });

    // Retain the audit record. Never publish a failed or incomplete design
    // through automatic UI, export, or project mutations.
    const requiresArtifact = experimentType !== 'diagnostic_digest';
    const evidence = typeof module !== 'undefined' && module.exports
      ? require('../../../shared/report-evidence') : window.ReportEvidence;
    const verification = evidence.reviewedChecks(designOutcome?.verification);
    const missingEvidence = requiresArtifact && (!constructId || !verification?.checks?.length ||
      verification.status === 'incomplete' || verification.notEvaluatedCount > 0 ||
      verification.checks.some(c => !['pass', 'warn', 'fail', 'not_applicable'].includes(c?.status)));
    if (!designOutcome?.success || missingEvidence || (requiresArtifact &&
        (verification.passed !== true || verification.status === 'fail' || verification.checks.some(c => c.status === 'fail')))) {
      const incomplete = designOutcome?.status === 'incomplete' || (designOutcome?.success && missingEvidence);
      return {
        success: false, workflowId, experimentType, executionRoute, evidenceBoundary: 'in_silico_computation',
        status: incomplete ? 'incomplete' : 'fail',
        constructId, verification: verification || null, stages, deliverables, optimization,
        errorCode: designOutcome?.errorCode || (incomplete ? 'VERIFICATION_INCOMPLETE' : 'VERIFICATION_FAILED'),
        error: designOutcome?.error || 'Verification was unsuccessful. Automatic delivery skipped.',
      };
    }

    // Stage 3: Diagnostic Digest Optimization (for cloning constructs)
    if (
      optimizeDigest &&
      constructRecord &&
      ['cloning', 'multi_part_cloning', 'mutagenesis', 'oligo_annealing'].includes(experimentType)
    ) {
      await runStage('diagnostic_digest_optimization', async () => {
        const opt = this.optimizeDiagnosticDigest({
          construct: {
            name: constructRecord.name,
            sequence: constructRecord.sequence,
            topology: constructRecord.topology,
            insertInterval: constructRecord.metadata?.insertInterval || null,
          },
          reference: vectorResolved,
          checkInvertedOrientation: true,
        });
        const existingDiag = designOutcome?.verification?.recommendedDiagnosticDigest || null;
        if (opt.recommended && (!existingDiag || opt.recommended.score > (existingDiag.score || 0))) {
          diagnosticDigest = opt.recommended;
          if (designOutcome?.verification) {
            designOutcome.verification.recommendedDiagnosticDigest = opt.recommended;
          }
          if (constructRecord.verificationReport) {
            constructRecord.verificationReport.recommendedDiagnosticDigest = opt.recommended;
          }
          return {
            summary: `Upgraded diagnostic digest to ${opt.recommended.enzymes.join('+')} (${opt.recommended.gelPercentage}% gel, score ${opt.recommended.score})`,
          };
        }
        diagnosticDigest = existingDiag || opt.recommended;
        return {
          summary: diagnosticDigest
            ? `Retained diagnostic digest ${diagnosticDigest.enzymes.join('+')} (${diagnosticDigest.gelPercentage}% gel)`
            : 'No diagnostic digest available',
        };
      });
    } else if (experimentType !== 'diagnostic_digest') {
      diagnosticDigest = designOutcome?.verification?.recommendedDiagnosticDigest || null;
    }

    // Stage 4: Diagnostic Gel Electrophoresis Visualization (best-effort in UI environments)
    if (executeGel) {
      const gelSvc = chat?.services?.gel || null;
      const gelLanes =
        experimentType === 'diagnostic_digest'
          ? designOutcome?.lanes || []
          : experimentType === 'pcr' && designOutcome?.constructLength
            ? [
                {
                  label: `${designOutcome.constructName || 'PCR Amplicon'} (${designOutcome.constructLength} bp)`,
                  fragments: [designOutcome.constructLength],
                  topology: 'linear',
                },
              ]
            : diagnosticDigest?.constructBandsBp?.length
              ? [
                  {
                    label: `Construct (${diagnosticDigest.enzymes.join('+')})`,
                    fragments: diagnosticDigest.constructBandsBp,
                    topology: 'linear',
                  },
                  ...(diagnosticDigest.emptyVectorBandsBp?.length
                    ? [
                        {
                          label: `Empty Vector (${diagnosticDigest.enzymes.join('+')})`,
                          fragments: diagnosticDigest.emptyVectorBandsBp,
                          topology: 'linear',
                        },
                      ]
                    : []),
                ]
              : [];
      const gelPct =
        diagnosticDigest?.gelPercentage || designOutcome?.recommendedGelPercentage || 1.0;
      const ladderType =
        diagnosticDigest?.ladderType || designOutcome?.recommendedLadder || '1kb';

      await runStage('gel_simulation', async () => {
        if (!gelLanes.length) return { skipped: true, summary: 'No gel lanes to simulate' };
        if (!gelSvc || typeof gelSvc.simulateGelElectrophoresis !== 'function') {
          deliverables.gelSimulation = {
            simulated: false,
            reason: 'gel_service_unavailable_in_headless_mode',
            gelPercentage: gelPct,
            ladderType,
            lanes: gelLanes,
          };
          return { skipped: true, summary: 'Prepared gel lanes (UI gel renderer unavailable in headless mode)' };
        }
        try {
          const gelRes = await gelSvc.simulateGelElectrophoresis({
            lanes: gelLanes,
            gelPercentage: gelPct,
            ladderType,
            showLadder: true,
          });
          deliverables.gelSimulation = {
            simulated: true,
            gelWindowId: gelRes?.gelWindowId || null,
            gelPercentage: gelPct,
            ladderType,
            laneCount: gelLanes.length,
          };
          return { summary: `Rendered ${gelLanes.length}-lane agarose gel (${gelPct}%, ${ladderType} ladder)` };
        } catch (err) {
          deliverables.gelSimulation = { simulated: false, error: err.message, gelPercentage: gelPct, lanes: gelLanes };
          return { skipped: true, summary: `Gel UI skipped: ${err.message}` };
        }
      });
    }

    // Stage 5: Open Verified Construct / Amplicon in Dedicated Workspace Tab (best-effort)
    if (executeOpenTab && constructId) {
      await runStage('open_construct_tab', async () => {
        const isCircular = constructRecord?.topology === 'circular';
        const hasInteractiveRuntime = Boolean(
          typeof window !== 'undefined' &&
            (typeof window.ipcRenderer?.invoke === 'function' ||
              (cloningService.app &&
                !cloningService.app.loadedGenomePath &&
                !Object.keys(cloningService.app.currentSequence || {}).length))
        );
        if (!hasInteractiveRuntime) {
          return { skipped: true, summary: 'Tab opening skipped in headless runtime' };
        }
        try {
          const tabRes = await cloningService.openConstructInTab({
            constructId,
            openPlasmidView: params.openPlasmidView !== undefined ? Boolean(params.openPlasmidView) : isCircular,
            newTab: params.newTab !== false,
            openSourceFiles: params.openSourceFiles !== false,
            savePrimers: executeSavePrimers,
          });
          deliverables.constructTab = tabRes;
          return {
            summary: `Opened ${constructRecord?.name || constructId} in tab${tabRes?.windowId ? ` (${tabRes.windowId})` : ''}`,
          };
        } catch (err) {
          deliverables.constructTab = { opened: false, error: err.message };
          return { skipped: true, summary: `Construct tab skipped: ${err.message}` };
        }
      });
    }

    // Collect all designed primers produced by this workflow for Stage 6 and delivery verification
    const collectDesignedPrimers = () => {
      if (experimentType === 'diagnostic_digest') return [];
      const fromRecord = (constructRecord?.primers || []).filter(p => p?.sequence);
      if (fromRecord.length) return fromRecord;
      const collected = [];
      const pushSide = (entry, role, fallbackName) => {
        if (!entry?.sequence) return;
        collected.push({
          role: entry.role || role,
          name: entry.suggestedName || entry.name || fallbackName,
          sequence: entry.sequence,
          fivePrimeTail: entry.fivePrimeTail || '',
          tm: entry.tm,
          gcContent: entry.gcContent,
          genomicStart: entry.genomicStart,
          genomicEnd: entry.genomicEnd,
          strand: entry.strand,
        });
      };
      const baseName = designOutcome?.constructName || constructRecord?.name || experimentType;
      if (designOutcome?.vectorPrimers) {
        pushSide(designOutcome.vectorPrimers.forward, 'vector_forward', `${baseName}_vec_F`);
        pushSide(designOutcome.vectorPrimers.reverse, 'vector_reverse', `${baseName}_vec_R`);
      }
      if (Array.isArray(designOutcome?.partPrimers)) {
        for (const pp of designOutcome.partPrimers) {
          pushSide(pp?.forward, 'forward', `${pp?.part || baseName}_F`);
          pushSide(pp?.reverse, 'reverse', `${pp?.part || baseName}_R`);
        }
      }
      if (Array.isArray(designOutcome?.primers)) {
        for (const p of designOutcome.primers) {
          pushSide(p, p?.role || 'primer', `${baseName}_${p?.role || 'primer'}`);
        }
      } else if (designOutcome?.primers) {
        pushSide(designOutcome.primers.forward, 'forward', `${baseName}_F`);
        pushSide(designOutcome.primers.reverse, 'reverse', `${baseName}_R`);
      }
      return collected;
    };
    const designedPrimers = collectDesignedPrimers();

    // Stage 6: Save Designed Primers (source genome track, opened construct tab, or primer library)
    if (executeSavePrimers && designedPrimers.length > 0) {
      await runStage('save_primers', async () => {
        if (experimentType === 'pcr' && designOutcome?.primers && chat?.services?.primer) {
          const primerSvc = chat.services.primer;
          const targetMeta = designOutcome.target || {};
          const chr = targetMeta.chromosome || params.chromosome || null;
          if (chr && cloningService.app?.currentSequence?.[chr]) {
            const saved = [];
            for (const side of ['forward', 'reverse']) {
              const p = designOutcome.primers[side];
              if (!p?.sequence || !Number.isFinite(p.genomicStart) || !Number.isFinite(p.genomicEnd)) continue;
              const requestedName =
                p.suggestedName || p.name || `${designOutcome.constructName}_${side === 'forward' ? 'F' : 'R'}`;
              try {
                const res = await primerSvc.savePrimer({
                  name: requestedName,
                  chromosome: chr,
                  start: p.genomicStart,
                  end: p.genomicEnd,
                  strand: p.strand || (side === 'forward' ? 1 : -1),
                  sequence: p.sequence,
                  description: `Autonomous PCR (${workflowId}, Tm ${p.tm ?? '?'}°C, GC ${p.gcContent ?? '?'}%)`,
                  onNameConflict: 'rename',
                });
                saved.push({
                  side,
                  role: side,
                  name: res?.savedName || res?.primer?.name || requestedName,
                  success: res?.success !== false,
                  target: 'source_genome_track',
                  chromosome: chr,
                  ...(res?.success === false && res?.error ? { error: res.error } : {}),
                });
              } catch (err) {
                saved.push({
                  side,
                  role: side,
                  name: requestedName,
                  success: false,
                  target: 'source_genome_track',
                  chromosome: chr,
                  error: err.message,
                });
              }
            }
            if (saved.length) {
              deliverables.savedPrimers = saved;
              const ok = saved.filter(s => s.success).length;
              return { summary: `Saved ${ok}/${saved.length} PCR primer(s) to source Primers track` };
            }
          }
        }

        if (Array.isArray(deliverables.constructTab?.savedPrimers) && deliverables.constructTab.savedPrimers.length > 0) {
          deliverables.savedPrimers = deliverables.constructTab.savedPrimers.slice();
          const ok = deliverables.savedPrimers.filter(s => s.success).length;
          return {
            summary: `Saved ${ok}/${deliverables.savedPrimers.length} primer(s) to construct Primers track`,
          };
        }

        if (typeof cloningService.app?.primerManager?.addPrimer === 'function') {
          const saved = [];
          const baseName = constructRecord?.name || designOutcome?.constructName || experimentType;
          for (const p of designedPrimers) {
            const requestedName = p.name || `${baseName}_${p.role || 'primer'}`;
            try {
              const added = await cloningService.app.primerManager.addPrimer(
                {
                  name: requestedName,
                  sequence: p.sequence,
                  fivePrimeTail: p.fivePrimeTail || '',
                  tags: [experimentType === 'pcr' ? 'pcr' : 'cloning', constructRecord?.operation || experimentType],
                  description: `${constructId ? `Construct ${constructId}` : `Workflow ${workflowId}`} (${p.role || 'primer'}, Tm ${p.tm ?? '?'}°C)`,
                  source: experimentType === 'pcr' ? 'pcr' : 'cloning',
                },
                { onNameConflict: 'rename', returnMeta: true }
              );
              saved.push({
                role: p.role || 'primer',
                name: added?.savedName || added?.primer?.name || added?.name || requestedName,
                requestedName,
                success: true,
                target: 'primer_library',
              });
            } catch (err) {
              saved.push({
                role: p.role || 'primer',
                name: requestedName,
                requestedName,
                success: false,
                target: 'primer_library',
                error: err?.message || String(err),
              });
            }
          }
          deliverables.savedPrimers = saved;
          const ok = saved.filter(s => s.success).length;
          return { summary: `Saved ${ok}/${saved.length} primer(s) to primer library` };
        }

        return {
          skipped: true,
          summary:
            experimentType === 'pcr'
              ? 'Source genome not loaded in active tab and no construct tab or primer library available; primers attached to amplicon artifact'
              : 'No construct tab or primer library available to persist designed primers',
        };
      });
    }

    // Stage 7: Export Full Experimental Design Report, Gel SVG & Oligo CSV
    if (executeExportReport && constructId) {
      await runStage('export_report', async () => {
        const reportRes = await cloningService.exportCloningProtocol({
          constructId,
          format: params.reportFormat || 'all',
          includeGelFigure: params.includeGelFigure !== false,
          openInTab: params.openReportInTab !== false,
          saveToFile: params.saveReportToFile !== false,
          reportTitle: params.reportTitle || null,
          protocolPreset: params.protocolPreset || null,
          protocolIds: params.protocolIds || null,
          referencedProtocolIds: params.referencedProtocolIds || null,
        });
        deliverables.report = {
          success: reportRes?.success === true,
          constructId: reportRes?.constructId,
          delivery: reportRes?.delivery,
          reportEvidence: reportRes?.reportEvidence,
          reportTitle: reportRes?.reportTitle || null,
          reportFilePath: reportRes?.reportFilePath || null,
          gelSvgFilePath: reportRes?.gelSvgFilePath || null,
          oligoCsvFilePath: reportRes?.oligoCsvFilePath || null,
          openedInTab: Boolean(reportRes?.openedInTab),
          oligoCount: reportRes?.oligoCount ?? null,
          recommendedTaC: reportRes?.recommendedTaC ?? designOutcome?.recommendedTaC ?? null,
        };
        return {
          summary: reportRes?.reportFilePath
            ? `Exported experimental design report (${reportRes.reportFilePath})`
            : `Generated experimental design report (${reportRes?.oligoCount ?? 0} oligo(s))`,
        };
      });
    }

    // Stage 8: Optional Non-Destructive Project Registry & Experiment Record Sync
    if (recordToProject && typeof chat?.manageProject === 'function') {
      await runStage('project_record', async () => {
        const projectId = params.projectId || chat.getBoundProjectId?.() || null;
        if (!projectId) {
          return { skipped: true, summary: 'No active projectId provided for project recording' };
        }
        const recordedPrimerIds = [];
        const primerList = constructRecord?.primers || [];
        for (const p of primerList) {
          if (!p?.sequence || !p?.name) continue;
          try {
            const pr = await chat.manageProject({
              action: 'save_primer',
              projectId,
              name: p.name,
              sequence: p.sequence,
              purpose: experimentType === 'pcr' ? 'PCR' : 'Cloning',
              ...(p.fivePrimeTail ? { fivePrimeTail: p.fivePrimeTail } : {}),
              notes: `Autonomous design workflow ${workflowId} (${constructId || experimentType})`,
            });
            const pid = pr?.primer?.id || pr?.primerId || null;
            if (pr?.success && pid) recordedPrimerIds.push(pid);
          } catch {
            /* Non-fatal: continue recording construct/experiment */
          }
        }

        let recordedConstructId = null;
        if (constructRecord) {
          try {
            const cr = await chat.manageProject({
              action: 'save_construct',
              projectId,
              name: constructRecord.name,
              assemblyMethod: constructRecord.operation || experimentType,
              insertDescription: `${constructRecord.length} bp (${constructRecord.topology})`,
              ...(recordedPrimerIds.length ? { primerIds: recordedPrimerIds } : {}),
              verificationStatus: designOutcome?.verification?.passed ? 'In-Silico Verified' : 'Needs Review',
              notes: `Construct ${constructRecord.constructId} · Workflow ${workflowId}`,
            });
            recordedConstructId = cr?.construct?.id || cr?.constructId || null;
          } catch {
            /* Non-fatal */
          }
        }

        let experimentRecord = null;
        try {
          const title =
            params.experimentTitle ||
            `${constructRecord?.name || experimentType} — Autonomous Design (${workflowId})`;
          const er = await chat.manageProject({
            action: 'create_experiment',
            projectId,
            title: title.slice(0, 160),
            category: params.experimentCategory || experimentType,
            objective:
              params.experimentObjective ||
              `Autonomous ${experimentType} design, closed-loop optimization, and in-silico verification (${workflowId}).`,
            results: [
              `Workflow ID: ${workflowId}`,
              `Experiment Type: ${experimentType}`,
              `Execution Route: ${executionRoute}`,
              `Evidence Boundary: in_silico_computation (not physical bench verification)`,
              ...(constructId ? [`Construct ID: ${constructId} (${constructRecord?.length || 0} bp)`] : []),
              `Verification Status: ${designOutcome?.status || 'completed'}`,
              ...(deliverables.report?.reportFilePath ? [`Report: ${deliverables.report.reportFilePath}`] : []),
            ].join('\n'),
            ...(recordedPrimerIds.length ? { primerIds: recordedPrimerIds } : {}),
            ...(recordedConstructId ? { constructIds: [recordedConstructId] } : {}),
          });
          if (er?.success) {
            experimentRecord = {
              experimentId: er.experimentId,
              experimentVersion: er.experimentVersion,
              status: er.status,
            };
          }
        } catch {
          /* Non-fatal */
        }

        deliverables.projectRecord = {
          projectId,
          primerIds: recordedPrimerIds,
          constructId: recordedConstructId,
          experimentRecord,
        };
        return {
          summary: `Recorded ${recordedPrimerIds.length} primer(s)${recordedConstructId ? ', 1 construct' : ''}${experimentRecord ? `, experiment v${experimentRecord.experimentVersion}` : ''} in project ${projectId}`,
        };
      });
    }

    const totalDurationMs = Date.now() - startedAt;
    const missingDeliveries = [];
    const { constructTab, report } = deliverables;
    if (params.executeOpenTab === true && !(constructTab?.success && constructTab.windowId && constructTab.constructId === constructId)) missingDeliveries.push('construct_tab');
    if (executeExportReport && (constructId || params.executeExportReport === true) &&
        (!report?.success || report.constructId !== constructId || report.reportEvidence?.missingSourceLengths ||
        (params.executeExportReport === true && params.saveReportToFile !== false && report.delivery?.report !== 'saved') ||
        (params.saveReportToFile === true && report.delivery?.report !== 'saved') ||
        (params.openReportInTab === true && !report.openedInTab))) missingDeliveries.push('report');
    if (params.executeGel === true && !deliverables.gelSimulation?.simulated) missingDeliveries.push('gel');
    const expectedPrimerCount = experimentType === 'diagnostic_digest' ? 0 : designedPrimers.length;
    if (
      params.executeSavePrimers === true &&
      expectedPrimerCount > 0 &&
      (deliverables.savedPrimers.length < expectedPrimerCount || deliverables.savedPrimers.some(p => !p.success))
    ) {
      missingDeliveries.push('saved_primers');
    }
    if (recordToProject && !deliverables.projectRecord?.experimentRecord) missingDeliveries.push('project_record');
    return {
      success: missingDeliveries.length === 0,
      missingDeliveries,
      ...(missingDeliveries.length ? { executionStatus: 'partial', errorCode: 'DELIVERY_INCOMPLETE', error: 'Missing delivery evidence: ' + missingDeliveries.join(', ') } : {}),
      workflowId,
      experimentType,
      executionRoute,
      evidenceBoundary: 'in_silico_computation',
      status: missingDeliveries.length ? 'incomplete' : designOutcome.status || 'pass',
      totalDurationMs,
      constructId,
      sha256: designOutcome?.sha256 || constructRecord?.sha256 || null,
      constructName: designOutcome?.constructName || constructRecord?.name || null,
      constructLength: designOutcome?.constructLength || constructRecord?.length || null,
      constructTopology: designOutcome?.constructTopology || constructRecord?.topology || null,
      method: designOutcome?.method || experimentType,
      strategySelectionSource: designOutcome?.strategySelectionSource || null,
      pinnedProtocol: designOutcome?.pinnedProtocol || null,
      vectorPreparation: designOutcome?.vectorPreparation || constructRecord?.metadata?.vectorPreparation || null,
      vectorPrimers: designOutcome?.vectorPrimers || null,
      vectorPcr: designOutcome?.vectorPcr || null,
      partCount: designOutcome?.partCount ?? constructRecord?.metadata?.partCount ?? null,
      partLengthsBp: designOutcome?.partLengthsBp || constructRecord?.metadata?.partLengthsBp || null,
      optimization,
      verification: designOutcome?.verification || null,
      primers: designOutcome?.primers || designOutcome?.partPrimers || null,
      verificationPrimers: designOutcome?.verificationPrimers || null,
      diagnosticDigest,
      recommendedTaC: designOutcome?.recommendedTaC ?? deliverables.report?.recommendedTaC ?? null,
      recommendedGelPercentage:
        diagnosticDigest?.gelPercentage ?? designOutcome?.recommendedGelPercentage ?? null,
      recommendedLadder: diagnosticDigest?.ladderType ?? designOutcome?.recommendedLadder ?? null,
      stages,
      deliverables,
      ...(strategyPlan?.recommended ? { plannedStrategy: strategyPlan.recommended } : {}),
      ...(designOutcome?.error ? { error: designOutcome.error, errorCode: designOutcome.errorCode } : {}),
    };
  }
}

if (typeof window !== 'undefined') window.ExperimentDesignEngine = ExperimentDesignEngine;
if (typeof module !== 'undefined' && module.exports) module.exports = ExperimentDesignEngine;

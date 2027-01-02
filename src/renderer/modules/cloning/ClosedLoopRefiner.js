'use strict';

/**
 * ClosedLoopRefiner - Autonomous Design -> Independent Simulation ->
 * Verification -> Feedback-Driven Iterative Refinement Engine.
 *
 * Strictly separates design synthesis from independent simulation judging:
 * every candidate design is verified by running actual wet-lab simulation steps
 * (in-silico PCR from raw primers + assembly/digestion/ligation from simulated
 * amplicon + 6-gate verification) and iteratively refined from structured
 * diagnostic codes until all hard checks pass or escalation is needed.
 */
class ClosedLoopRefiner {
  static _getDeps() {
    const Cloning =
      typeof window !== 'undefined' && window.CloningOperations
        ? window.CloningOperations
        : require('../CloningOperations');
    const Designer =
      typeof window !== 'undefined' && window.PrimerDesigner
        ? window.PrimerDesigner
        : require('../PrimerDesigner');
    const Planner =
      typeof window !== 'undefined' && window.CloningStrategyPlanner
        ? window.CloningStrategyPlanner
        : require('./CloningStrategyPlanner');
    const Verifier =
      typeof window !== 'undefined' && window.CloningVerificationEngine
        ? window.CloningVerificationEngine
        : require('./CloningVerificationEngine');
    return { Cloning, Designer, Planner, Verifier };
  }

  /**
   * Build exact Type IIS flanking adapters and primer spacer parameters using
   * each enzyme's true cut geometry (handles BsaI/BsmBI 1bp, BbsI 2bp,
   * PaqCI 4bp spacers, and SapI 3bp overhangs).
   */
  static _buildTypeIIsAdapters(enzyme, ohLeft, ohRight, db, Cloning) {
    const geom = Cloning.resolveTypeIIsGeometry(enzyme, db);
    const spacer = Cloning.generateTypeIIsSpacer(geom.spacerLen, enzyme.recognition);
    const rcSpacer = Cloning.reverseComplement(spacer);
    const clamp = 'GCAT';
    const rcClamp = Cloning.reverseComplement(clamp);
    const leftAdapter = `${clamp}${enzyme.recognition}${spacer}${ohRight}`;
    const rightAdapter = `${ohLeft}${rcSpacer}${Cloning.reverseComplement(enzyme.recognition)}${rcClamp}`;
    return { geom, spacer, leftAdapter, rightAdapter };
  }

  /**
   * Guard domestication strictly to annotated CDS frames (never codon-mutating
   * promoters, terminators, RBS, ori, or non-coding regions).
   */
  static _resolveDomesticationOptions(seq, features = [], sourceType = null, hasExplicitFusion = false, host = 'ecoli', db = null) {
    const codingFeatures = this._extractCodingFeatures(features, seq.length);
    if (codingFeatures.length > 0) {
      return { host, database: db, cdsFeatures: codingFeatures };
    }
    if (sourceType === 'region' || (!hasExplicitFusion && !this._looksLikeSingleCds(seq))) {
      return { host, database: db, cdsFeatures: [] };
    }
    return { host, database: db };
  }

  /**
   * Lexicographic candidate comparator: prefers fewer not_evaluated gates,
   * fewer failures, fewer warnings, then lower thermodynamic penalty.
   */
  static _isBetterOutcome(cand, incumbent) {
    if (!incumbent) return true;
    const cNe = Number(cand.verification?.notEvaluatedCount) || 0;
    const iNe = Number(incumbent.verification?.notEvaluatedCount) || 0;
    if (cNe !== iNe) return cNe < iNe;
    if (cand.verification.failCount !== incumbent.verification.failCount) {
      return cand.verification.failCount < incumbent.verification.failCount;
    }
    if (cand.verification.warnCount !== incumbent.verification.warnCount) {
      return cand.verification.warnCount < incumbent.verification.warnCount;
    }
    return (cand.verification.penaltyScore ?? 999) < (incumbent.verification.penaltyScore ?? 999);
  }

  static _classifyOptimizationOutcome({ iterations, finalVerification, initialPenaltyScore, finalPenaltyScore, strategyEscalated }) {
    if (!finalVerification?.passed) return 'failed';
    if (strategyEscalated) return 'escalated_and_passed';
    if (iterations.length <= 1 && finalVerification.warnCount === 0) return 'first_pass_clean';
    const hadInitialFail = Number(iterations[0]?.failCount) > 0 || iterations[0]?.status === 'fail';
    if (hadInitialFail) return 'repaired_failures';
    if (Number.isFinite(initialPenaltyScore) && Number.isFinite(finalPenaltyScore) && finalPenaltyScore < initialPenaltyScore) {
      return 'optimized_warnings';
    }
    return finalVerification.warnCount > 0 ? 'best_effort_with_warnings' : 'first_pass_clean';
  }

  /**
   * Multi-Strategy Pareto Optimization: when method === 'auto' and not hard-pinned
   * to a single protocol, evaluates Top-K feasible strategies via full independent
   * simulation + 6-gate verification and ranks them on a composite wet-lab utility
   * score (hard gate pass, warnings, domestication edits, oligo length/count, vector prep).
   */
  static runMultiStrategyPareto(options = {}) {
    const { Cloning, Planner } = this._getDeps();
    const db = options.database || Cloning.enzymeDatabase();
    const vecSeq = Cloning.cleanSequence(options.vector?.sequence || options.vector, 'Vector');
    const rawInsSeq = Cloning.cleanSequence(options.insert?.sequence || options.insert, 'Insert');
    const plan = Planner.planStrategy({
      vector: { sequence: vecSeq, topology: options.vector?.topology || 'circular', features: options.vector?.features || [] },
      insert: { sequence: rawInsSeq },
      goal: options.goal || 'expression',
      insertionSite: options.insertionPosition,
      protocols: options.protocols,
      database: db,
    });

    const pinned = Planner.deriveProtocolStrategyConstraint(options.protocols);
    if ((options.method && options.method !== 'auto') || pinned) {
      return this.run(options);
    }

    const feasibleMethods = (plan.strategies || [])
      .filter(s => s.feasible)
      .map(s => s.method)
      .filter((v, i, arr) => arr.indexOf(v) === i)
      .slice(0, 3);

    if (feasibleMethods.length <= 1) {
      return this.run(options);
    }

    const scoreUtility = res => {
      if (!res?.construct || !res?.verification) return -1e6;
      const v = res.verification;
      if (!v.passed || v.failCount > 0 || (v.notEvaluatedCount || 0) > 0) {
        return -10000 - (v.failCount || 1) * 1000 - (v.penaltyScore || 0);
      }
      const domCount = Array.isArray(res.domestication) ? res.domestication.length : 0;
      const primerLengths = [
        res.primers?.forward?.length || 0,
        res.primers?.reverse?.length || 0,
        res.vectorPrimers?.forward?.length || 0,
        res.vectorPrimers?.reverse?.length || 0,
      ].filter(l => l > 0);
      const maxOligoLen = primerLengths.length ? Math.max(...primerLengths) : 0;
      const longOligoPenalty = maxOligoLen > 60 ? (maxOligoLen - 60) * 1.5 : 0;
      const oligoCountPenalty = primerLengths.length * 2;
      const vecPcrPenalty = res.vectorPreparation === 'pcr' ? 8 : 0;
      const scarlessBonus = res.method !== 'restriction_insertion' ? 4 : 0;
      return Number(
        (
          100 -
          (v.warnCount || 0) * 15 -
          (v.penaltyScore || 0) * 0.2 -
          domCount * 6 -
          longOligoPenalty -
          oligoCountPenalty -
          vecPcrPenalty +
          scarlessBonus
        ).toFixed(2)
      );
    };

    const evaluated = [];
    for (const candidateMethod of feasibleMethods) {
      options.signal?.throwIfAborted?.();
      const res = this.run({
        ...options,
        method: candidateMethod,
        allowStrategyFallback: false,
        maxIterations: Math.min(4, Number(options.maxIterations) || 6),
      });
      const utilityScore = scoreUtility(res);
      evaluated.push({
        method: candidateMethod,
        utilityScore,
        result: res,
        summary: {
          method: candidateMethod,
          passed: Boolean(res.success && res.verification?.passed),
          status: res.status,
          failCount: res.verification?.failCount ?? 1,
          warnCount: res.verification?.warnCount ?? 0,
          penaltyScore: res.verification?.penaltyScore ?? null,
          domesticationCount: Array.isArray(res.domestication) ? res.domestication.length : 0,
          vectorPreparation: res.vectorPreparation || 'linearized',
          oligoCount: [res.primers?.forward, res.primers?.reverse, res.vectorPrimers?.forward, res.vectorPrimers?.reverse].filter(Boolean).length,
          maxOligoLengthNt: Math.max(
            0,
            res.primers?.forward?.length || 0,
            res.primers?.reverse?.length || 0,
            res.vectorPrimers?.forward?.length || 0,
            res.vectorPrimers?.reverse?.length || 0
          ),
          utilityScore,
        },
      });
    }

    evaluated.sort((a, b) => b.utilityScore - a.utilityScore);
    const winner = evaluated[0];
    if (!winner?.result?.success) {
      // Fall back to standard single-track run with strategy escalation enabled
      const fallback = this.run(options);
      return {
        ...fallback,
        candidateComparison: evaluated.map(e => e.summary),
      };
    }

    return {
      ...winner.result,
      strategySelectionSource: 'pareto_multi_strategy',
      candidateComparison: evaluated.map(e => ({ ...e.summary, selected: e.method === winner.method })),
    };
  }

  /**
   * Multi-strategy Pareto comparison for multi-part assemblies (2..8 parts):
   * simulates Golden Gate, NEBuilder HiFi, and In-Fusion independently and picks
   * the highest composite wet-lab utility winner.
   */
  static runMultiPartPareto(options = {}) {
    const { Planner } = this._getDeps();
    const pinned = Planner.deriveProtocolStrategyConstraint(options.protocols);
    const requestedMethod = options.method || 'auto';
    if ((requestedMethod && requestedMethod !== 'auto') || pinned) {
      return this.runMultiPart(options);
    }

    const candidates = ['golden_gate', 'nebuilder', 'in_fusion'];
    const scoreUtility = res => {
      if (!res?.construct || !res.verification) return -1000;
      const v = res.verification;
      if (!v.passed || v.failCount > 0 || v.notEvaluatedCount > 0) {
        return -500 - (v.failCount || 1) * 100 - (v.notEvaluatedCount || 0) * 50;
      }
      let u = 100;
      u -= (v.warnCount || 0) * 15;
      u -= (Array.isArray(res.domestication) ? res.domestication.length : 0) * 6;
      const oligos = [
        res.vectorPrimers?.forward,
        res.vectorPrimers?.reverse,
        ...(res.partPrimers || []).flatMap(p => [p?.forward, p?.reverse]),
      ].filter(Boolean);
      const maxLen = oligos.reduce((m, p) => Math.max(m, p.length || p.sequence?.length || 0), 0);
      if (maxLen > 60) u -= (maxLen - 60) * 0.5;
      if (res.vectorPreparation === 'pcr') u -= 4;
      if (Number.isFinite(res.taSpreadC) && res.taSpreadC <= 3.0) u += 3;
      if (Array.isArray(res.protocolCompatibilityWarnings) && res.protocolCompatibilityWarnings.length) {
        u -= res.protocolCompatibilityWarnings.length * 8;
      }
      return Number(u.toFixed(2));
    };

    const evaluated = [];
    for (const candidateMethod of candidates) {
      options.signal?.throwIfAborted?.();
      const res = this.runMultiPart({
        ...options,
        method: candidateMethod,
        allowStrategyFallback: false,
        maxIterations: Math.min(4, Number(options.maxIterations) || 6),
      });
      const utilityScore = scoreUtility(res);
      const oligos = [
        res.vectorPrimers?.forward,
        res.vectorPrimers?.reverse,
        ...(res.partPrimers || []).flatMap(p => [p?.forward, p?.reverse]),
      ].filter(Boolean);
      evaluated.push({
        method: candidateMethod,
        utilityScore,
        result: res,
        summary: {
          method: candidateMethod,
          passed: Boolean(res.success && res.verification?.passed),
          status: res.status,
          failCount: res.verification?.failCount ?? 1,
          warnCount: res.verification?.warnCount ?? 0,
          penaltyScore: res.verification?.penaltyScore ?? null,
          domesticationCount: Array.isArray(res.domestication) ? res.domestication.length : 0,
          vectorPreparation: res.vectorPreparation || 'linearized',
          oligoCount: oligos.length,
          maxOligoLengthNt: oligos.reduce((m, p) => Math.max(m, p.length || p.sequence?.length || 0), 0),
          unifiedTaC: res.unifiedTaC ?? null,
          utilityScore,
        },
      });
    }

    evaluated.sort((a, b) => b.utilityScore - a.utilityScore);
    const winner = evaluated[0];
    if (!winner?.result?.success) {
      const fallback = this.runMultiPart(options);
      return {
        ...fallback,
        candidateComparison: evaluated.map(e => e.summary),
      };
    }

    return {
      ...winner.result,
      strategySelectionSource: 'pareto_multi_strategy',
      candidateComparison: evaluated.map(e => ({ ...e.summary, selected: e.method === winner.method })),
    };
  }

  /**
   * Run autonomous closed-loop cloning design, simulation, verification, and refinement.
   */
  static run({
    vector,
    insert,
    pcrTemplate = null,
    method = 'auto',
    vectorPreparation = 'auto',
    enzymes = null,
    ggEnzyme = null,
    ggOverhangs = null,
    insertionPosition = null,
    overlapLength = null,
    goal = 'expression',
    expectedProtein = null,
    fusionLeadingSeq = '',
    fusionTrailingSeq = '',
    stripStopCodon = false,
    allowDomestication = true,
    allowStrategyFallback = true,
    host = 'ecoli',
    maxIterations = 6,
    targetTm = null,
    minPrimerLength = null,
    maxPrimerLength = null,
    protocols = null,
    signal = null,
    onProgress = null,
    database = null,
  } = {}) {
    const { Cloning, Designer, Planner, Verifier } = this._getDeps();
    const db = database || Cloning.enzymeDatabase();

    // Compile all protocol design constraints via ProtocolConstraintAdapter
    const protoConstraints =
      typeof Planner?.deriveProtocolDesignConstraints === 'function'
        ? Planner.deriveProtocolDesignConstraints(protocols)
        : {
            tmConditions: null,
            primer: { targetTmC: 60.0, minAnnealingLength: 18, maxAnnealingLength: 28, maxTmDiffC: null, clampBases: null },
            mutagenesis: { primerStyle: null, targetTmC: null, minAnnealingLength: null, maxAnnealingLength: null, maxTmDiffC: null, maxConstructBp: null },
            overlap: { min: 15, max: 40, recommended: 24, multiPartRecommended: 24 },
            digest: { bufferName: null, compatibleEnzymes: [] },
            assembly: { partCountRange: null, maxConstructBp: null },
          };
    const hasNum = v => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
    const overlapMin = protoConstraints.overlap.min;
    const overlapMax = protoConstraints.overlap.max;
    const effOverlapLength = hasNum(overlapLength)
      ? Number(overlapLength)
      : protoConstraints.overlap.recommended;
    const effTargetTm = hasNum(targetTm)
      ? Number(targetTm)
      : protoConstraints.primer.targetTmC;
    const effMinPrimerLen = hasNum(minPrimerLength)
      ? Number(minPrimerLength)
      : protoConstraints.primer.minAnnealingLength;
    const effMaxPrimerLen = hasNum(maxPrimerLength)
      ? Number(maxPrimerLength)
      : protoConstraints.primer.maxAnnealingLength;
    const tmConditions = protoConstraints.tmConditions;
    const maxTmDiffC = protoConstraints.primer.maxTmDiffC;
    const clampBasesLen = protoConstraints.primer.clampBases;

    const vecSeq = Cloning.cleanSequence(vector?.sequence || vector, 'Vector');
    const vecTopology = vector?.topology || 'circular';
    const vecFeatures = Array.isArray(vector?.features) ? vector.features.map(f => ({ ...f })) : [];
    const vecName = vector?.name || 'vector';

    const rawInsSeq = Cloning.cleanSequence(insert?.sequence || insert, 'Insert');
    const insFeatures = Array.isArray(insert?.features) ? insert.features.map(f => ({ ...f })) : [];
    const insName = insert?.name || 'insert';
    const insSourceType = insert?.sourceType || null;

    // Plan initial strategy if method === 'auto' or gather alternate enzyme pairs for repair
    const plan = Planner.planStrategy({
      vector: { sequence: vecSeq, topology: vecTopology, features: vecFeatures },
      insert: { sequence: rawInsSeq },
      goal,
      insertionSite: insertionPosition,
      protocols,
      database: db,
    });

    const pinned = Planner.deriveProtocolStrategyConstraint(protocols);
    const seamlessMethods = Planner.SEAMLESS_METHODS || ['nebuilder', 'gibson', 'in_fusion'];
    const fallbackSeamlessMethod =
      (Array.isArray(protocols?.assembly?.compatibility?.cloningMethods)
        ? protocols.assembly.compatibility.cloningMethods
            .map(m => String(m).toLowerCase())
            .find(m => seamlessMethods.includes(m))
        : null) || 'nebuilder';

    let initialMethod;
    let workingMethod;
    let strategySelectionSource = 'auto_ranked';
    let initialEscalated = false;
    let initialEscalationReason = null;

    const normalizedVecPrep = String(vectorPreparation || 'auto').toLowerCase();
    const useVectorPcr = normalizedVecPrep === 'pcr';

    if (method && method !== 'auto') {
      initialMethod = method;
      workingMethod = method;
      strategySelectionSource = 'explicit_method';
    } else if (pinned) {
      strategySelectionSource = pinned.source === 'turn_reference' ? 'user_protocol_reference' : 'protocol_pinned';
      if (plan.pinnedProtocol?.feasible === false) {
        if (!allowStrategyFallback) {
          const reason =
            plan.pinnedProtocol.warning ||
            `Referenced protocol "${pinned.protocol.name}" (${pinned.method}) is infeasible for this vector/insert.`;
          return {
            success: false,
            status: 'fail',
            method: pinned.method,
            initialMethod: pinned.method,
            strategySelectionSource,
            pinnedProtocol: plan.pinnedProtocol,
            strategyEscalated: false,
            escalationReason: null,
            repaired: false,
            totalIterations: 0,
            iterations: [],
            construct: null,
            primers: null,
            verificationPrimers: null,
            pcrAmplicon: null,
            domestication: [],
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
                  gate: 'G0_strategy_planning',
                  severity: 'fail',
                  code: 'PINNED_PROTOCOL_INFEASIBLE',
                  message: reason,
                  repairHint:
                    plan.recommended?.feasible
                      ? `Enable allowStrategyFallback=true or switch to ${plan.recommended.method}.`
                      : 'Adjust vector/insert or choose another cloning protocol.',
                },
              ],
            },
            strategyPlan: plan,
          };
        }
        initialMethod = pinned.method;
        workingMethod = plan.recommended?.method || fallbackSeamlessMethod;
        initialEscalated = workingMethod !== initialMethod;
        initialEscalationReason = `${plan.pinnedProtocol.warning} Escalated to ${workingMethod}.`;
      } else {
        initialMethod = plan.recommended?.method || pinned.method;
        workingMethod = initialMethod;
      }
    } else {
      initialMethod = plan.recommended?.method || fallbackSeamlessMethod;
      if (useVectorPcr && initialMethod === 'restriction_insertion') {
        initialMethod = fallbackSeamlessMethod;
      }
      workingMethod = initialMethod;
      strategySelectionSource = 'auto_ranked';
    }

    const restrictionStrategy = plan.strategies.find(s => s.method === 'restriction_insertion');
    const candidateEnzymePairs = [];
    if (Array.isArray(enzymes) && enzymes.length > 0) {
      candidateEnzymePairs.push(enzymes);
    }
    if (restrictionStrategy?.enzymes?.length === 2) {
      candidateEnzymePairs.push(restrictionStrategy.enzymes);
    }
    for (const alt of restrictionStrategy?.alternateEnzymePairs || []) {
      candidateEnzymePairs.push(alt);
    }

    const ggStrategy = plan.strategies.find(s => s.method === 'golden_gate');
    const seamlessPlan = plan.strategies.find(s => seamlessMethods.includes(s.method));
    const fallbackGgEnzymes = [ggEnzyme, pinned?.ggEnzyme, ggStrategy?.enzyme, 'BsaI', 'BsmBI', 'BbsI', 'SapI', 'PaqCI']
      .filter(Boolean)
      .filter((v, i, arr) => arr.indexOf(v) === i);
    const initialGgEnzyme = fallbackGgEnzymes[0] || 'BsaI';
    const initialGgGeom =
      typeof Cloning?.resolveTypeIIsGeometry === 'function'
        ? Cloning.resolveTypeIIsGeometry(initialGgEnzyme, db)
        : { overhangLen: 4, spacerLen: 1 };
    const resolvedInsertionPosition = hasNum(insertionPosition)
      ? Number(insertionPosition)
      : seamlessPlan?.insertionPosition || Math.floor(vecSeq.length / 2);
    // Auto-select inverse PCR vector linearization when planStrategy reports no unique cutter
    const autoNeedsVectorPcr =
      normalizedVecPrep === 'auto' &&
      seamlessMethods.includes(workingMethod) &&
      seamlessPlan?.linearizationMode === 'inverse_pcr';
    const resolvedVectorPrep = useVectorPcr || autoNeedsVectorPcr ? 'pcr' : normalizedVecPrep;
    const vectorFusionContext =
      typeof Planner?.detectVectorFusionContext === 'function'
        ? Planner.detectVectorFusionContext(vecSeq, vecFeatures, resolvedInsertionPosition)
        : null;

    // Auto-derive vector N-term / C-term fusion tag context when user requests fusion
    // or an annotated fusion tag sits immediately adjacent (<=24 bp) to the insertion site.
    let effectiveFusionLeadingSeq = fusionLeadingSeq ? String(fusionLeadingSeq) : '';
    let effectiveFusionTrailingSeq = fusionTrailingSeq ? String(fusionTrailingSeq) : '';
    let autoFusionTagDetected = null;
    if (!effectiveFusionLeadingSeq && vectorFusionContext?.upstreamTags?.length) {
      const nearestUp = vectorFusionContext.upstreamTags
        .slice()
        .sort((a, b) => a.distanceBp - b.distanceBp)[0];
      if (
        nearestUp &&
        (goal === 'fusion_n_term' || (goal === 'expression' && nearestUp.distanceBp <= 24)) &&
        nearestUp.start < resolvedInsertionPosition &&
        resolvedInsertionPosition - nearestUp.start <= 150
      ) {
        effectiveFusionLeadingSeq = vecSeq.slice(nearestUp.start - 1, resolvedInsertionPosition - 1);
        autoFusionTagDetected = { side: 'N-term', tag: nearestUp.name, distanceBp: nearestUp.distanceBp };
      }
    }
    if (!effectiveFusionTrailingSeq && vectorFusionContext?.downstreamTags?.length) {
      const nearestDown = vectorFusionContext.downstreamTags
        .slice()
        .sort((a, b) => a.distanceBp - b.distanceBp)[0];
      if (
        nearestDown &&
        (goal === 'fusion_c_term' || (goal === 'expression' && nearestDown.distanceBp <= 24)) &&
        nearestDown.end >= resolvedInsertionPosition &&
        nearestDown.end - resolvedInsertionPosition <= 150
      ) {
        effectiveFusionTrailingSeq = vecSeq.slice(resolvedInsertionPosition - 1, nearestDown.end);
        autoFusionTagDetected = autoFusionTagDetected || { side: 'C-term', tag: nearestDown.name, distanceBp: nearestDown.distanceBp };
      }
    }
    const plannedLinearizeEnzyme =
      resolvedVectorPrep !== 'pcr' && seamlessPlan?.linearizationMode === 'single_digest'
        ? seamlessPlan.linearizationEnzyme || null
        : null;

    // Working mutable refinement state
    const state = {
      method: workingMethod,
      enzymePairIdx: 0,
      enzymes: candidateEnzymePairs[0] || ['EcoRI', 'XhoI'],
      ggEnzymeIdx: 0,
      ggEnzyme: initialGgEnzyme,
      ggOverhangs:
        Array.isArray(ggOverhangs) && ggOverhangs.length === 2
          ? ggOverhangs.slice()
          : typeof Cloning?.getHighFidelityOverhangs === 'function'
            ? Cloning.getHighFidelityOverhangs(initialGgGeom.overhangLen, 2)
            : (Cloning.HIGH_FIDELITY_4BP_OVERHANGS || ['GGAG', 'CGCT']).slice(0, 2),
      insertionPosition: resolvedInsertionPosition,
      hasExplicitInsertionPosition: hasNum(insertionPosition),
      linearizationEnzyme: plannedLinearizeEnzyme,
      overlapLength: Math.max(overlapMin, Math.min(overlapMax, effOverlapLength)),
      overlapMin,
      overlapMax,
      overlapShift: 0,
      vecLeftOverlapShare: 0,
      vecRightOverlapShare: 0,
      framePad5p: '',
      framePad3p: '',
      stripStopCodon: Boolean(stripStopCodon),
      isCtermFusion: Boolean(effectiveFusionTrailingSeq) || goal === 'fusion_c_term',
      fusionLeadingLength: effectiveFusionLeadingSeq ? effectiveFusionLeadingSeq.length : 0,
      hasExplicitFusionOrProtein: Boolean(expectedProtein || effectiveFusionLeadingSeq || effectiveFusionTrailingSeq),
      workingInsertSeq: rawInsSeq,
      domesticationLog: [],
      excludePrimerPairs: [],
      excludeVectorPrimerPairs: [],
      vectorPreparation: resolvedVectorPrep,
      minPrimerLength: Math.max(15, effMinPrimerLen),
      maxPrimerLength: Math.max(22, effMaxPrimerLen),
      targetTm: effTargetTm,
      tmConditions,
      pcrProtocol: protocols?.pcr || null,
      maxTmDiffC,
      clampBasesLen,
      strategyEscalated: initialEscalated,
      escalationReason: initialEscalationReason,
    };

    const visitedStates = new Set();
    const iterations = [];
    let bestOutcome = null;
    let lastFailure = null;
    let initialPenaltyScore = null;

    const stateSignature = () =>
      JSON.stringify([
        state.method,
        state.enzymes,
        state.ggEnzyme,
        state.ggOverhangs,
        state.insertionPosition,
        state.overlapLength,
        state.overlapShift,
        state.vecLeftOverlapShare,
        state.vecRightOverlapShare,
        state.framePad5p,
        state.framePad3p,
        state.stripStopCodon,
        state.workingInsertSeq.length,
        state.domesticationLog.length,
        state.excludePrimerPairs.length,
        state.excludeVectorPrimerPairs.length,
        state.minPrimerLength,
        state.maxPrimerLength,
        state.targetTm,
      ]);

    const isBetter = (cand, incumbent) => this._isBetterOutcome(cand, incumbent);

    const cap = Math.max(1, Math.min(12, Number(maxIterations) || 6));

    for (let iter = 1; iter <= cap; iter++) {
      signal?.throwIfAborted?.();
      try {
        onProgress?.({ stage: 'design_and_optimize', iteration: iter, maxIterations: cap, method: state.method });
      } catch {
        /* progress callbacks must never throw */
      }
      visitedStates.add(stateSignature());
      const actionsTaken = [];

      // Prepare current insert sequence (optionally stripping terminal stop codon for C-term fusion)
      let currentIns = state.workingInsertSeq;
      if (state.stripStopCodon && /^(TAA|TAG|TGA)$/.test(currentIns.slice(-3))) {
        currentIns = currentIns.slice(0, -3);
      }

      // 1. DESIGN + INDEPENDENT SIMULATION for current method
      let attempt;
      try {
        attempt = this._designAndSimulateOnce({
          state,
          vecSeq,
          vecTopology,
          vecFeatures,
          vecName,
          insSeq: currentIns,
          insFeatures,
          insName,
          insSourceType,
          pcrTemplate,
          goal,
          fusionLeadingSeq: effectiveFusionLeadingSeq,
          fusionTrailingSeq: effectiveFusionTrailingSeq,
          expectedProtein,
          db,
          Cloning,
          Designer,
          Verifier,
        });
      } catch (simError) {
        // Simulation itself threw (e.g., enzyme does not cut vector, internal cut site broke restriction/GG digest, etc.)
        const failDiag = this._classifySimulationError(simError.message, state, Cloning, db);
        attempt = {
          construct: null,
          primers: null,
          pcrResult: null,
          verification: {
            status: 'fail',
            passed: false,
            failCount: 1,
            warnCount: 0,
            passCount: 0,
            penaltyScore: 200,
            checks: [],
            diagnostics: [failDiag],
            verifiedAt: new Date().toISOString(),
          },
          error: simError.message,
        };
      }

      // Retain the failure for reporting only. It must never compete with
      // candidates or change how the next attempt is selected.
      if (!attempt.construct) lastFailure = attempt.verification;
      if (initialPenaltyScore === null && Number.isFinite(attempt.verification?.penaltyScore)) {
        initialPenaltyScore = attempt.verification.penaltyScore;
      }
      const diagCodes = attempt.verification.diagnostics.map(d => d.code);

      if (attempt.construct && isBetter(attempt, bestOutcome)) {
        bestOutcome = { ...attempt, method: state.method, iteration: iter, stateSnapshot: { ...state } };
      }

      // Check convergence (all hard errors cleared and no repairable warnings remaining on early exit)
      if (attempt.verification.status === 'pass') {
        iterations.push({
          iteration: iter,
          method: state.method,
          status: attempt.verification.status,
          failCount: 0,
          warnCount: 0,
          diagnostics: [],
          actionsTaken: ['Converged: applicable checks passed.'],
        });
        break;
      }

      if (iter === cap) {
        iterations.push({
          iteration: iter,
          method: state.method,
          status: attempt.verification.status,
          failCount: attempt.verification.failCount,
          warnCount: attempt.verification.warnCount,
          diagnostics: diagCodes,
          actionsTaken: ['Reached maximum refinement iterations.'],
        });
        break;
      }

      // 2. FEEDBACK-DRIVEN AUTOMATIC REPAIR
      const repaired = this._applyFeedbackRepair({
        diagnostics: attempt.verification.diagnostics,
        state,
        insFeatures,
        insSourceType,
        candidateEnzymePairs,
        fallbackGgEnzymes,
        allowDomestication,
        allowStrategyFallback,
        host,
        db,
        attempt,
        Planner,
        Cloning,
        actionsTaken,
      });

      iterations.push({
        iteration: iter,
        method: state.method,
        status: attempt.verification.status,
        failCount: attempt.verification.failCount,
        warnCount: attempt.verification.warnCount,
        diagnostics: diagCodes,
        actionsTaken,
      });

      if (!repaired || visitedStates.has(stateSignature())) {
        // Attempt strategy escalation if allowed and not yet on seamless assembly
        if (allowStrategyFallback && !seamlessMethods.includes(state.method)) {
          state.method = fallbackSeamlessMethod;
          if (normalizedVecPrep === 'auto' && seamlessPlan?.linearizationMode === 'inverse_pcr') {
            state.vectorPreparation = 'pcr';
          }
          state.strategyEscalated = true;
          state.escalationReason = `Escalated from ${initialMethod} to ${fallbackSeamlessMethod} seamless assembly due to unresolved diagnostics: ${diagCodes.join(', ')}`;
          state.excludePrimerPairs = [];
          actionsTaken.push(state.escalationReason);
          if (!visitedStates.has(stateSignature())) continue;
        }
        break;
      }
    }

    const final = bestOutcome || {
      construct: null,
      primers: null,
      pcrResult: null,
      method: state.method,
      verification: lastFailure || {
        status: 'fail',
        passed: false,
        failCount: 1,
        warnCount: 0,
        passCount: 0,
        checks: [],
        diagnostics: [],
      },
    };
    const finalPenaltyScore = Number.isFinite(final.verification?.penaltyScore) ? final.verification.penaltyScore : null;
    const improvementDelta =
      initialPenaltyScore !== null && finalPenaltyScore !== null
        ? Number((initialPenaltyScore - finalPenaltyScore).toFixed(2))
        : 0;
    const optimizationOutcome = this._classifyOptimizationOutcome({
      iterations,
      finalVerification: final.verification,
      initialPenaltyScore,
      finalPenaltyScore,
      strategyEscalated: state.strategyEscalated,
    });

    // Design colony PCR & Sanger sequencing verification primers for the final construct
    let verificationPrimers = null;
    if (final.construct?.sequence) {
      try {
        const insIdx = final.construct.sequence.indexOf(state.workingInsertSeq.slice(0, 30));
        const insStart = final.construct.insertInterval?.start || (insIdx >= 0 ? insIdx + 1 : 1);
        const insEnd =
          final.construct.insertInterval?.end ||
          Math.min(final.construct.sequence.length, insStart + state.workingInsertSeq.length - 1);
        verificationPrimers = Planner.designVerificationPrimers(final.construct.sequence, {
          insertStart: insStart,
          insertEnd: insEnd,
          topology: final.construct.topology,
          emptyVectorSeq: vecSeq,
        });
      } catch {
        verificationPrimers = null;
      }
    }

    return {
      success: Boolean(final.construct && final.verification.passed),
      status: final.verification.status,
      method: final.method,
      initialMethod,
      strategySelectionSource,
      pinnedProtocol: plan.pinnedProtocol || null,
      enzymes:
        final.method === 'restriction_insertion'
          ? state.enzymes
          : final.method === 'golden_gate'
            ? [state.ggEnzyme]
            : [],
      strategyEscalated: state.strategyEscalated,
      escalationReason: state.escalationReason,
      repaired: iterations.length > 1 && Boolean(final.verification.passed),
      optimizationOutcome,
      initialPenaltyScore,
      finalPenaltyScore,
      improvementDelta,
      totalIterations: iterations.length,
      iterations,
      construct: final.construct,
      primers: final.primers,
      vectorPreparation: final.vectorPcr ? 'pcr' : state.vectorPreparation === 'pcr' ? 'pcr' : 'linearized',
      linearizationMode: final.vectorPcr
        ? 'inverse_pcr'
        : final.linearizationEnzyme
          ? 'single_digest'
          : state.vectorPreparation === 'pcr'
            ? 'inverse_pcr'
            : 'prelinearized',
      linearizationEnzyme: final.vectorPcr ? null : final.linearizationEnzyme || null,
      vectorPrimers: final.vectorPrimers || null,
      vectorPcr: final.vectorPcr
        ? {
            length: final.vectorPcr.sequence.length,
            ampliconCount: final.vectorPcr.ampliconCount,
            offTargetAmplicons: final.vectorPcr.offTargetAmplicons,
            thermodynamics: final.vectorPcr.thermodynamics,
          }
        : null,
      ...(vectorFusionContext ? { vectorFusionContext } : {}),
      ...(autoFusionTagDetected ? { autoFusionTagDetected } : {}),
      verificationPrimers,
      pcrAmplicon: final.pcrResult
        ? {
            length: final.pcrResult.sequence.length,
            ampliconCount: final.pcrResult.ampliconCount,
            offTargetAmplicons: final.pcrResult.offTargetAmplicons,
            thermodynamics: final.pcrResult.thermodynamics,
          }
        : null,
      domestication: state.domesticationLog,
      verification: final.verification,
      strategyPlan: plan,
    };
  }

  static _extractCodingFeatures(features, seqLen) {
    if (!Array.isArray(features) || !features.length || !Number.isFinite(seqLen) || seqLen < 3) return [];
    return features
      .filter(f => {
        if (String(f?.type || '').toUpperCase() !== 'CDS') return false;
        if (f?.qualifiers && Object.prototype.hasOwnProperty.call(f.qualifiers, 'pseudo')) return false;
        const s = Number(f.start);
        const e = Number(f.end);
        return Number.isFinite(s) && Number.isFinite(e) && s >= 1 && e >= s && s <= seqLen;
      })
      .map((f, idx) => ({
        name: f.name || f.qualifiers?.gene || f.qualifiers?.locus_tag || `CDS_${idx + 1}`,
        start: Math.max(1, Math.floor(Number(f.start))),
        end: Math.min(seqLen, Math.floor(Number(f.end))),
        strand: f.strand === -1 || f.strand === '-' ? -1 : 1,
      }))
      .filter(f => f.end - f.start + 1 >= 3);
  }

  static _looksLikeSingleCds(seq) {
    const s = String(seq || '').toUpperCase();
    return s.length >= 30 && s.length % 3 === 0 && /^(ATG|GTG|TTG)/.test(s);
  }

  static _findSequenceOrigin1(constructSeq, targetSeq, circular = true) {
    if (!constructSeq || !targetSeq) return null;
    const direct = constructSeq.indexOf(targetSeq);
    if (direct !== -1) return direct + 1;
    if (circular) {
      const wrapped = (constructSeq + constructSeq).indexOf(targetSeq);
      if (wrapped !== -1 && wrapped < constructSeq.length) return wrapped + 1;
    }
    return null;
  }

  static _prepareVectorByPcr({
    vecSeq,
    vecTopology = 'circular',
    vecFeatures = [],
    vecName = 'vector',
    pos0 = 0,
    forwardTail = '',
    reverseTail = '',
    targetTm = 60.0,
    minPrimerLength = 18,
    maxPrimerLength = 28,
    maxTmDiffC = null,
    excludePairKeys = [],
    tmConditions = null,
    pcrProtocol = null,
    Cloning,
    Designer,
  }) {
    const effectivePos0 =
      vecTopology === 'circular' ? ((pos0 % vecSeq.length) + vecSeq.length) % vecSeq.length : 0;
    const linVec =
      vecTopology === 'circular'
        ? vecSeq.slice(effectivePos0) + vecSeq.slice(0, effectivePos0)
        : vecSeq;
    const designed = Designer.designCloningPrimers(linVec, {
      method: 'pcr',
      forwardTail,
      reverseTail,
      targetTm,
      minPrimerLength,
      maxPrimerLength,
      ...(maxTmDiffC ? { maxTmDiffC } : {}),
      excludePairKeys,
      ...(tmConditions ? { conditions: tmConditions } : {}),
      ...(pcrProtocol ? { pcrProtocol } : {}),
    });
    if (!designed.best) {
      throw new Error(`Could not design inverse PCR primers to linearize vector "${vecName}".`);
    }
    const vectorPcr = Cloning.pcr(
      {
        forward: designed.best.forward.sequence,
        reverse: designed.best.reverse.sequence,
        forwardTail: designed.best.forward.fivePrimeTail,
        reverseTail: designed.best.reverse.fivePrimeTail,
      },
      {
        sequence: vecSeq,
        topology: vecTopology,
        chromosome: vecName,
        features: vecFeatures,
        ...(tmConditions ? { bindingStringency: tmConditions } : {}),
      }
    );
    return {
      vectorPrimers: designed.best,
      vectorPcr,
      linearizedVec: vectorPcr.sequence,
      mappedFeatures: vectorPcr.features,
    };
  }

  static _designAndSimulateOnce({
    state,
    vecSeq,
    vecTopology,
    vecFeatures,
    vecName,
    insSeq,
    insFeatures,
    insName,
    insSourceType = null,
    pcrTemplate,
    goal = 'expression',
    fusionLeadingSeq,
    fusionTrailingSeq,
    expectedProtein,
    db,
    Cloning,
    Designer,
    Verifier,
  }) {
    const method = state.method;
    const templateSeq = pcrTemplate?.sequence || insSeq;
    const templateTopology = pcrTemplate?.topology || 'linear';
    const templateFeatures = pcrTemplate?.features || insFeatures;

    let designedPair = null;
    let pcrResult = null;
    let vectorPrimers = null;
    let vectorPcr = null;
    let usedLinearizationEnzyme = null;
    let construct = null;
    let fusionStart = null;
    let fusionEnd = null;
    let insertOrigin1 = null;
    const padBases = n => (n === 1 ? 'G' : n === 2 ? 'GG' : '');
    const framePad5p = state.framePad5p || '';
    const framePad3p = state.framePad3p || '';

    if (method === 'restriction_insertion') {
      const [e1Name, e2Name] = state.enzymes.length >= 2 ? state.enzymes : [state.enzymes[0], state.enzymes[0]];
      const e1 = Cloning.resolveEnzyme(e1Name, db);
      const e2 = Cloning.resolveEnzyme(e2Name, db);

      // Order enzymes according to vector cut order so backbone -> insert direction aligns
      const vecDigest = Cloning.digest(vecSeq, [e1.name, e2.name], { topology: vecTopology, database: db });
      if (vecDigest.events.length !== 2 && !(vecTopology === 'circular' && vecDigest.events.length === 1)) {
        throw new Error(`Vector digestion with ${e1.name}/${e2.name} produced ${vecDigest.events.length} cut(s).`);
      }
      const backbone = Cloning._selectBackboneFragment(vecDigest.fragments, 'marker');
      const leftEnzymeName = backbone.cutEnzymes[1]; // right end of backbone meets left end of insert
      const rightEnzymeName = backbone.cutEnzymes[0]; // right end of insert meets left end of backbone
      const leftEnz = Cloning.resolveEnzyme(leftEnzymeName.split('+')[0], db);
      const rightEnz = Cloning.resolveEnzyme(rightEnzymeName.split('+')[0], db);

      const leftProf = typeof db.getReactionProfile === 'function' ? db.getReactionProfile(leftEnz.name) : null;
      const rightProf = typeof db.getReactionProfile === 'function' ? db.getReactionProfile(rightEnz.name) : null;
      const baseClamp =
        state.clampBasesLen !== null && state.clampBasesLen !== undefined && Number.isFinite(Number(state.clampBasesLen))
          ? Number(state.clampBasesLen)
          : 4;
      const leftClampLength = Math.max(baseClamp, leftProf?.minEndCleavageBp || 4);
      const rightClampLength = Math.max(baseClamp, rightProf?.minEndCleavageBp || 4);

      const primerDesign = Designer.designCloningPrimers(insSeq, {
        method: 'restriction',
        leftRecognition: leftEnz.recognition,
        rightRecognition: rightEnz.recognition,
        leftClampLength,
        rightClampLength,
        framePad5p,
        framePad3p,
        targetTm: state.targetTm,
        minPrimerLength: state.minPrimerLength,
        maxPrimerLength: state.maxPrimerLength,
        ...(state.maxTmDiffC ? { maxTmDiffC: state.maxTmDiffC } : {}),
        excludePairKeys: state.excludePrimerPairs,
        ...(state.tmConditions ? { conditions: state.tmConditions } : {}),
        ...(state.pcrProtocol ? { pcrProtocol: state.pcrProtocol } : {}),
      });
      designedPair = primerDesign.best;
      if (!designedPair) throw new Error('Could not design restriction cloning primers meeting criteria.');

      // Independent Step 1: In-silico PCR from raw primers on template
      pcrResult = Cloning.pcr(
        {
          forward: designedPair.forward.sequence,
          reverse: designedPair.reverse.sequence,
          forwardTail: designedPair.forward.fivePrimeTail,
          reverseTail: designedPair.reverse.fivePrimeTail,
        },
        {
          sequence: templateSeq,
          topology: templateTopology,
          chromosome: pcrTemplate?.name || insName,
          features: templateFeatures,
          ...(state.tmConditions ? { bindingStringency: state.tmConditions } : {}),
        }
      );

      // Independent Step 2: Restriction digest & ligation using the simulated PCR amplicon!
      construct = Cloning.restrictionCloning(
        {
          enzymes: `${leftEnz.name}, ${rightEnz.name}`,
          insertSequence: pcrResult.sequence,
          insertFeatures: pcrResult.features.length
            ? pcrResult.features
            : [{ type: 'CDS', name: insName, start: 1, end: pcrResult.sequence.length, strand: 1 }],
        },
        {
          sequence: vecSeq,
          topology: vecTopology,
          chromosome: vecName,
          features: vecFeatures,
        }
      );

      // Compute fusion region if leading/trailing fusion sequence is being checked
      insertOrigin1 = this._findSequenceOrigin1(construct.sequence, insSeq, construct.topology === 'circular');
      if (construct.insertInterval) {
        // Skip the left enzyme cut overhang + frame pad to locate insert ORF start if no leading fusion seq
        const leftAfterCut = leftEnz.recognition.length - leftEnz.topCut;
        if (!Number.isFinite(insertOrigin1)) {
          insertOrigin1 = construct.insertInterval.start + leftAfterCut + framePad5p.length;
        }
        if (fusionLeadingSeq) {
          const leadIdx = construct.sequence.indexOf(fusionLeadingSeq.toUpperCase());
          if (leadIdx !== -1) {
            fusionStart = leadIdx + 1;
            fusionEnd = construct.insertInterval.end;
          }
        } else {
          fusionStart = construct.insertInterval.start + leftAfterCut;
          fusionEnd = construct.insertInterval.end;
        }
      }
    } else if (method === 'golden_gate') {
      const enzyme = Cloning.resolveEnzyme(state.ggEnzyme, db);
      const { geom, spacer, leftAdapter, rightAdapter } = this._buildTypeIIsAdapters(
        enzyme,
        state.ggOverhangs[0],
        state.ggOverhangs[1],
        db,
        Cloning
      );
      const [ohLeft, ohRight] =
        state.ggOverhangs.length === 2 &&
        state.ggOverhangs.every(oh => oh.length === geom.overhangLen)
          ? state.ggOverhangs
          : Cloning.getHighFidelityOverhangs(geom.overhangLen, 2);
      const adapterInfo =
        ohLeft === state.ggOverhangs[0] && ohRight === state.ggOverhangs[1]
          ? { leftAdapter, rightAdapter, spacer }
          : this._buildTypeIIsAdapters(enzyme, ohLeft, ohRight, db, Cloning);

      const primerDesign = Designer.designCloningPrimers(insSeq, {
        method: 'golden_gate',
        typeIIsRecognition: enzyme.recognition,
        spacer: adapterInfo.spacer,
        spacerLength: geom.spacerLen,
        leftOverhang: ohLeft,
        rightOverhang: ohRight,
        framePad5p,
        framePad3p,
        targetTm: state.targetTm,
        minPrimerLength: state.minPrimerLength,
        maxPrimerLength: state.maxPrimerLength,
        ...(state.maxTmDiffC ? { maxTmDiffC: state.maxTmDiffC } : {}),
        excludePairKeys: state.excludePrimerPairs,
        ...(state.tmConditions ? { conditions: state.tmConditions } : {}),
        ...(state.pcrProtocol ? { pcrProtocol: state.pcrProtocol } : {}),
      });
      designedPair = primerDesign.best;
      if (!designedPair) throw new Error('Could not design Golden Gate primers meeting criteria.');

      // Independent Step 1: In-silico PCR
      pcrResult = Cloning.pcr(
        {
          forward: designedPair.forward.sequence,
          reverse: designedPair.reverse.sequence,
          forwardTail: designedPair.forward.fivePrimeTail,
          reverseTail: designedPair.reverse.fivePrimeTail,
        },
        {
          sequence: templateSeq,
          topology: templateTopology,
          chromosome: pcrTemplate?.name || insName,
          features: templateFeatures,
          ...(state.tmConditions ? { bindingStringency: state.tmConditions } : {}),
        }
      );

      // Prepare acceptor vector: if vectorPreparation === 'pcr', amplify with outward Type IIS adapters;
      // else if vector already has 2 Type IIS sites use it directly;
      // otherwise linearize at insertionPosition with outward Type IIS adapters.
      const existingVecCuts = Cloning.findCuts(vecSeq, [enzyme.name], db, { topology: vecTopology });
      let acceptorPart;
      if (state.vectorPreparation === 'pcr') {
        const pos0 = ((state.insertionPosition - 1 + state.overlapShift) % vecSeq.length + vecSeq.length) % vecSeq.length;
        const vecPrep = this._prepareVectorByPcr({
          vecSeq,
          vecTopology,
          vecFeatures,
          vecName,
          pos0,
          forwardTail: adapterInfo.leftAdapter,
          reverseTail: Cloning.reverseComplement(adapterInfo.rightAdapter),
          targetTm: state.targetTm,
          minPrimerLength: state.minPrimerLength,
          maxPrimerLength: state.maxPrimerLength,
          maxTmDiffC: state.maxTmDiffC,
          excludePairKeys: state.excludeVectorPrimerPairs,
          tmConditions: state.tmConditions,
          pcrProtocol: state.pcrProtocol,
          Cloning,
          Designer,
        });
        vectorPrimers = vecPrep.vectorPrimers;
        vectorPcr = vecPrep.vectorPcr;
        acceptorPart = {
          name: `${vecName}_gg_acceptor`,
          sequence: vecPrep.linearizedVec,
          topology: 'linear',
          features: vecPrep.mappedFeatures,
        };
      } else if (existingVecCuts.length === 2) {
        acceptorPart = { name: vecName, sequence: vecSeq, topology: vecTopology, features: vecFeatures };
      } else {
        const pos0 = Math.max(0, Math.min(vecSeq.length - 1, state.insertionPosition - 1));
        const linearized = vecSeq.slice(pos0) + vecSeq.slice(0, pos0);
        const mappedVecFeatures = Cloning._mapFeaturesToFragment(vecFeatures, vecSeq.length, pos0, vecSeq.length, true, 0).mapped;
        acceptorPart = {
          name: `${vecName}_gg_acceptor`,
          sequence: adapterInfo.leftAdapter + linearized + adapterInfo.rightAdapter,
          topology: 'linear',
          features: mappedVecFeatures.map(f => ({
            ...f,
            start: f.start + adapterInfo.leftAdapter.length,
            end: f.end + adapterInfo.leftAdapter.length,
          })),
        };
      }

      // Independent Step 2: Golden Gate assembly simulation
      construct = Cloning.goldenGate({
        enzyme: enzyme.name,
        topology: 'circular',
        parts: [
          acceptorPart,
          {
            name: insName,
            sequence: pcrResult.sequence,
            topology: 'linear',
            features: pcrResult.features.length
              ? pcrResult.features
              : [{ type: 'CDS', name: insName, start: 1, end: pcrResult.sequence.length, strand: 1 }],
          },
        ],
      });

      insertOrigin1 = this._findSequenceOrigin1(construct.sequence, insSeq, construct.topology === 'circular');
      if (Number.isFinite(insertOrigin1)) {
        fusionStart = insertOrigin1 - framePad5p.length;
        fusionEnd = insertOrigin1 + insSeq.length - 1;
      }
    } else if (method === 'gateway_bp' || method === 'gateway') {
      const primerDesign = Designer.designCloningPrimers(insSeq, {
        method: 'gateway',
        framePad5p,
        framePad3p,
        targetTm: state.targetTm,
        minPrimerLength: state.minPrimerLength,
        maxPrimerLength: state.maxPrimerLength,
        ...(state.maxTmDiffC ? { maxTmDiffC: state.maxTmDiffC } : {}),
        excludePairKeys: state.excludePrimerPairs,
        ...(state.tmConditions ? { conditions: state.tmConditions } : {}),
        ...(state.pcrProtocol ? { pcrProtocol: state.pcrProtocol } : {}),
      });
      designedPair = primerDesign.best;
      if (!designedPair) throw new Error('Could not design Gateway attB1/attB2 cloning primers.');

      // Independent Step 1: In-silico PCR with attB1/attB2 tails
      pcrResult = Cloning.pcr(
        {
          forward: designedPair.forward.sequence,
          reverse: designedPair.reverse.sequence,
          forwardTail: designedPair.forward.fivePrimeTail,
          reverseTail: designedPair.reverse.fivePrimeTail,
        },
        {
          sequence: templateSeq,
          topology: templateTopology,
          chromosome: pcrTemplate?.name || insName,
          features: templateFeatures,
        }
      );

      // Independent Step 2: Gateway BP recombination into pDONR vector
      construct = Cloning.gatewayBP(
        { sequence: pcrResult.sequence, label: insName },
        { sequence: vecSeq, label: vecName, features: vecFeatures }
      );
      insertOrigin1 = this._findSequenceOrigin1(construct.sequence, insSeq, construct.topology === 'circular');
      if (Number.isFinite(insertOrigin1)) {
        construct.insertInterval = {
          start: insertOrigin1,
          end: insertOrigin1 + insSeq.length - 1,
          length: insSeq.length,
        };
        fusionStart = insertOrigin1 - framePad5p.length;
        fusionEnd = insertOrigin1 + insSeq.length - 1;
      }
    } else if (method === 'gateway_lr') {
      // Independent Gateway LR recombination: Entry Clone (insert) × Destination Vector (vector)
      construct = Cloning.gatewayLR(
        { sequence: insSeq, label: insName, features: insFeatures },
        { sequence: vecSeq, label: vecName, features: vecFeatures }
      );
      const cargoFeat = (construct.features || []).find(f => f.name === 'cargo');
      if (cargoFeat) {
        construct.insertInterval = {
          start: cargoFeat.start,
          end: cargoFeat.end,
          length: cargoFeat.end - cargoFeat.start + 1,
        };
        insertOrigin1 = cargoFeat.start;
        fusionStart = cargoFeat.start;
        fusionEnd = cargoFeat.end;
      }
    } else {
      // Seamless overlap assembly: nebuilder / gibson / in_fusion / overlap_pcr
      const pos0 = ((state.insertionPosition - 1 + state.overlapShift) % vecSeq.length + vecSeq.length) % vecSeq.length;
      const armLen = state.overlapLength;
      const linVecRaw =
        vecTopology === 'circular' ? vecSeq.slice(pos0) + vecSeq.slice(0, pos0) : vecSeq;
      let linearizedVec;
      let mappedVecFeatures;
      let vec0Share = 0;
      let vec1Share = 0;
      if (state.vectorPreparation === 'pcr') {
        vec0Share = Math.max(0, Math.min(armLen, state.vecLeftOverlapShare || 0));
        vec1Share = Math.max(0, Math.min(armLen, state.vecRightOverlapShare || 0));
        const vecForwardTail = vec1Share > 0 ? insSeq.slice(-vec1Share) : '';
        const vecReverseTail = vec0Share > 0 ? Cloning.reverseComplement(insSeq.slice(0, vec0Share)) : '';
        const vecPrep = this._prepareVectorByPcr({
          vecSeq,
          vecTopology,
          vecFeatures,
          vecName,
          pos0,
          forwardTail: vecForwardTail,
          reverseTail: vecReverseTail,
          targetTm: state.targetTm,
          minPrimerLength: state.minPrimerLength,
          maxPrimerLength: state.maxPrimerLength,
          maxTmDiffC: state.maxTmDiffC,
          excludePairKeys: state.excludeVectorPrimerPairs,
          tmConditions: state.tmConditions,
          pcrProtocol: state.pcrProtocol,
          Cloning,
          Designer,
        });
        vectorPrimers = vecPrep.vectorPrimers;
        vectorPcr = vecPrep.vectorPcr;
        linearizedVec = vecPrep.linearizedVec;
        mappedVecFeatures = vecPrep.mappedFeatures;
      } else if (
        state.linearizationEnzyme &&
        state.overlapShift === 0 &&
        !state.hasExplicitInsertionPosition &&
        !state.hasExplicitFusionOrProtein &&
        vecTopology === 'circular'
      ) {
        try {
          const singleDig = Cloning.digest(vecSeq, [state.linearizationEnzyme], {
            topology: vecTopology,
            features: vecFeatures,
            database: db,
          });
          const fragSeq = singleDig?.fragments?.length === 1 ? singleDig.fragments[0]?.top || singleDig.fragments[0]?.sequence : null;
          if (fragSeq) {
            linearizedVec = fragSeq;
            mappedVecFeatures = singleDig.fragments[0].features || [];
            usedLinearizationEnzyme = state.linearizationEnzyme;
          }
        } catch {
          usedLinearizationEnzyme = null;
        }
        if (!linearizedVec) {
          linearizedVec = linVecRaw;
          mappedVecFeatures = Cloning._mapFeaturesToFragment(
            vecFeatures,
            vecSeq.length,
            pos0,
            vecSeq.length,
            true,
            0
          ).mapped;
        }
      } else {
        linearizedVec = linVecRaw;
        mappedVecFeatures = Cloning._mapFeaturesToFragment(
          vecFeatures,
          vecSeq.length,
          pos0,
          vecSeq.length,
          true,
          0
        ).mapped;
      }

      const flankBase = state.vectorPreparation === 'pcr' ? linVecRaw : linearizedVec;
      const insLeftShare = Math.max(0, armLen - vec0Share);
      const insRightShare = Math.max(0, armLen - vec1Share);
      // Right end of linearizedVec meets 5' end of insert; left end of linearizedVec meets 3' end of insert
      const vectorLeftFlank = insLeftShare > 0 ? flankBase.slice(-insLeftShare) : '';
      const vectorRightFlank = insRightShare > 0 ? flankBase.slice(0, insRightShare) : '';

      const primerDesign = Designer.designCloningPrimers(insSeq, {
        method,
        vectorLeftFlank,
        vectorRightFlank,
        framePad5p,
        framePad3p,
        targetTm: state.targetTm,
        minPrimerLength: state.minPrimerLength,
        maxPrimerLength: state.maxPrimerLength,
        ...(state.maxTmDiffC ? { maxTmDiffC: state.maxTmDiffC } : {}),
        excludePairKeys: state.excludePrimerPairs,
        ...(state.tmConditions ? { conditions: state.tmConditions } : {}),
        ...(state.pcrProtocol ? { pcrProtocol: state.pcrProtocol } : {}),
      });
      designedPair = primerDesign.best;
      if (!designedPair) throw new Error(`Could not design ${method} primers meeting criteria.`);

      // Independent Step 1: In-silico PCR
      pcrResult = Cloning.pcr(
        {
          forward: designedPair.forward.sequence,
          reverse: designedPair.reverse.sequence,
          forwardTail: designedPair.forward.fivePrimeTail,
          reverseTail: designedPair.reverse.fivePrimeTail,
        },
        {
          sequence: templateSeq,
          topology: templateTopology,
          chromosome: pcrTemplate?.name || insName,
          features: templateFeatures,
          ...(state.tmConditions ? { bindingStringency: state.tmConditions } : {}),
        }
      );

      // Independent Step 2: Overlap assembly simulation
      const minOv = method === 'in_fusion' || method === 'overlap_pcr' ? 15 : Math.min(20, armLen);
      construct = Cloning.overlapAssembly(
        [
          { name: vecName, sequence: linearizedVec, topology: 'linear', features: mappedVecFeatures },
          {
            name: insName,
            sequence: pcrResult.sequence,
            topology: 'linear',
            features: pcrResult.features.length
              ? pcrResult.features
              : [{ type: 'CDS', name: insName, start: 1, end: pcrResult.sequence.length, strand: 1 }],
          },
        ],
        { minOverlap: minOv, topology: 'circular', method }
      );

      insertOrigin1 = this._findSequenceOrigin1(construct.sequence, insSeq, construct.topology === 'circular');
      if (fusionLeadingSeq) {
        const leadIdx = construct.sequence.indexOf(fusionLeadingSeq.toUpperCase());
        if (leadIdx !== -1) {
          fusionStart = leadIdx + 1;
          fusionEnd = leadIdx + fusionLeadingSeq.length + framePad5p.length + insSeq.length + fusionTrailingSeq.length;
        }
      } else if (Number.isFinite(insertOrigin1)) {
        fusionStart = insertOrigin1 - framePad5p.length;
        fusionEnd = insertOrigin1 + insSeq.length - 1 + fusionTrailingSeq.length;
      }
    }

    // Determine Gate 1 reading-frame verification targets based on design intent and insert annotations:
    //  1) Explicit expectedProtein or N/C-terminal fusion sequences -> strict single fusion ORF check
    //  2) Annotated CDS features in insert (e.g., multi-gene operon or gene with upstream/downstream flanks)
    //     -> verify each CDS independently in its own coordinates and strand
    //  3) Unannotated raw DNA sequence -> verify single ORF only if it looks like a coding sequence
    //  4) Annotated non-coding genomic region (0 CDS) -> skip frame-0 translation
    const hasExplicitFusionOrProtein = Boolean(expectedProtein || fusionLeadingSeq || fusionTrailingSeq);
    let verifyFusionStart = null;
    let verifyFusionEnd = null;
    let cdsTargets = null;

    if (hasExplicitFusionOrProtein) {
      verifyFusionStart = fusionStart;
      verifyFusionEnd = fusionEnd;
    } else {
      const codingFeatures = this._extractCodingFeatures(insFeatures, insSeq.length);
      if (codingFeatures.length > 0 && Number.isFinite(insertOrigin1)) {
        cdsTargets = codingFeatures.map(f => ({
          name: f.name,
          cdsStart: insertOrigin1 + f.start - 1,
          cdsEnd: insertOrigin1 + f.end - 1,
          strand: f.strand,
        }));
      } else if (
        insSourceType !== 'region' &&
        goal !== 'knockout' &&
        this._looksLikeSingleCds(insSeq) &&
        Number.isFinite(insertOrigin1)
      ) {
        cdsTargets = [
          {
            name: insName,
            cdsStart: insertOrigin1 - framePad5p.length,
            cdsEnd: insertOrigin1 + insSeq.length - 1,
            strand: 1,
          },
        ];
      }
    }

    // 3. INDEPENDENT 6-GATE VERIFICATION
    const vecLabel = `${vecName} (vector PCR)`;
    const verifyPcrResults =
      vectorPcr && pcrResult
        ? [
            { label: insName, pcrResult },
            { label: vecLabel, pcrResult: vectorPcr },
          ]
        : null;
    const verifyPrimerPairs =
      vectorPrimers && designedPair
        ? [
            { label: insName, forward: designedPair.forward, reverse: designedPair.reverse },
            { label: vecLabel, forward: vectorPrimers.forward, reverse: vectorPrimers.reverse },
          ]
        : null;

    const verification = Verifier.verify({
      construct,
      method,
      vector: { sequence: vecSeq, topology: vecTopology },
      insert: { sequence: insSeq },
      primers: designedPair,
      primerPairs: verifyPrimerPairs,
      pcrResult,
      pcrResults: verifyPcrResults,
      expectedTopology: 'circular',
      expectedProtein,
      fusionCdsStart: verifyFusionStart,
      fusionCdsEnd: verifyFusionEnd,
      cdsTargets,
      enzymes: method === 'restriction_insertion' ? state.enzymes : [state.ggEnzyme],
      tmConditions: state.tmConditions || null,
      maxTmDiffC: state.maxTmDiffC ?? null,
      database: db,
    });

    return {
      construct,
      primers: designedPair,
      pcrResult,
      vectorPrimers,
      vectorPcr,
      linearizationEnzyme: usedLinearizationEnzyme,
      verification,
      padUsed: padBases(framePad5p.length),
    };
  }

  static _classifySimulationError(message, state, Cloning = null, db = null) {
    const msg = String(message || '');
    if (state.method === 'golden_gate' && Cloning && db) {
      try {
        const internalCuts = Cloning.findCuts(state.workingInsertSeq, [state.ggEnzyme], db, { topology: 'linear' });
        if (internalCuts.length > 0) {
          return {
            code: 'INTERNAL_TYPE_IIS_SITE',
            gate: 'G4_digest_ligation_fidelity',
            severity: 'fail',
            message: `Insert contains ${internalCuts.length} internal ${state.ggEnzyme} site(s) preventing Golden Gate assembly: ${msg}`,
            repairHint: 'Domesticate internal Type IIS site(s) via synonymous mutations or switch enzyme.',
            data: { enzyme: state.ggEnzyme, internalCuts },
          };
        }
      } catch {
        // fall through
      }
    }
    if (/Insert digestion produced (\d+) cut/i.test(msg)) {
      return {
        code: 'INTERNAL_ENZYME_SITE',
        gate: 'G4_digest_ligation_fidelity',
        severity: 'fail',
        message: msg,
        repairHint: 'Switch restriction enzymes, domesticate insert, or switch to seamless assembly.',
        data: { enzymes: state.enzymes },
      };
    }
    if (/Vector digestion produced/i.test(msg) || /No .* site found/i.test(msg)) {
      return {
        code: 'VECTOR_DIGEST_INFEASIBLE',
        gate: 'G4_digest_ligation_fidelity',
        severity: 'fail',
        message: msg,
        repairHint: 'Switch restriction enzymes or escalate to NEBuilder/Gibson seamless assembly.',
        data: { enzymes: state.enzymes },
      };
    }
    if (/Golden Gate .* overhangs cannot assemble/i.test(msg)) {
      return {
        code: 'LOW_GG_FIDELITY',
        gate: 'G4_digest_ligation_fidelity',
        severity: 'fail',
        message: msg,
        repairHint: 'Assign orthogonal 4-bp overhangs.',
        data: {},
      };
    }
    return {
      code: 'SIMULATION_ERROR',
      gate: 'G1_structure_and_frame',
      severity: 'fail',
      message: msg,
      repairHint: 'Adjust parameters or switch cloning strategy.',
      data: {},
    };
  }

  static _applyFeedbackRepair({
    diagnostics,
    state,
    insFeatures = [],
    insSourceType = null,
    candidateEnzymePairs,
    fallbackGgEnzymes,
    allowDomestication,
    allowStrategyFallback,
    host,
    db,
    attempt,
    Planner,
    Cloning,
    actionsTaken,
  }) {
    let changed = false;
    const codes = new Set(diagnostics.map(d => d.code));

    const resolveDomesticationOptions = () =>
      this._resolveDomesticationOptions(
        state.workingInsertSeq,
        insFeatures,
        insSourceType,
        state.hasExplicitFusionOrProtein,
        host,
        db
      );

    // 1. Frameshift repair (smart nucleotide padding avoiding stop codons & forbidden sites)
    if (codes.has('FRAMESHIFT_AT_JUNCTION')) {
      const diag = diagnostics.find(d => d.code === 'FRAMESHIFT_AT_JUNCTION');
      const padBp = diag?.data?.suggestedPadBp || 1;
      const forbiddenMotifs =
        state.method === 'restriction_insertion'
          ? state.enzymes.map(e => db.get(e)?.recognition).filter(Boolean)
          : state.method === 'golden_gate'
            ? [db.get(state.ggEnzyme)?.recognition].filter(Boolean)
            : [];
      const pad = Planner.chooseSmartFramePad(padBp, {
        afterSeq: state.workingInsertSeq.slice(0, 6),
        forbiddenMotifs,
      });
      if (pad && state.framePad5p !== pad) {
        state.framePad5p = pad;
        actionsTaken.push(`Added ${padBp}-bp frame pad ("${pad}") at 5′ junction to restore reading frame.`);
        changed = true;
      }
    }

    // 2. Premature stop codon in C-terminal fusion -> strip native terminal stop codon only
    if (codes.has('PREMATURE_STOP_CODON') && !state.stripStopCodon && state.isCtermFusion) {
      const diag = diagnostics.find(d => d.code === 'PREMATURE_STOP_CODON');
      const stopIdx = diag?.data?.prematureStopCodonIndex;
      const expectedTerminalCodonIdx = Math.floor(
        ((state.fusionLeadingLength || 0) + state.framePad5p.length + state.workingInsertSeq.length) / 3
      );
      const stopIsAtInsertEnd = !Number.isFinite(stopIdx) || stopIdx === expectedTerminalCodonIdx;
      if (stopIsAtInsertEnd && /^(TAA|TAG|TGA)$/.test(state.workingInsertSeq.slice(-3))) {
        state.stripStopCodon = true;
        actionsTaken.push('Stripped native terminal stop codon from insert to preserve fusion ORF.');
        changed = true;
      }
    }

    // 3. Internal enzyme site or infeasible restriction digest
    if (codes.has('INTERNAL_ENZYME_SITE') || codes.has('VECTOR_DIGEST_INFEASIBLE') || codes.has('NON_DIRECTIONAL_RISK')) {
      if (state.method === 'restriction_insertion') {
        if (state.enzymePairIdx + 1 < candidateEnzymePairs.length) {
          state.enzymePairIdx += 1;
          state.enzymes = candidateEnzymePairs[state.enzymePairIdx];
          state.excludePrimerPairs = [];
          actionsTaken.push(`Switched restriction enzymes to ${state.enzymes.join(' + ')}.`);
          changed = true;
        } else if (allowDomestication && codes.has('INTERNAL_ENZYME_SITE')) {
          const dom = Planner.domesticateSequence(
            state.workingInsertSeq,
            state.enzymes,
            resolveDomesticationOptions()
          );
          if (dom.success && dom.mutationCount > 0) {
            state.workingInsertSeq = dom.domesticatedSequence;
            state.domesticationLog.push(...dom.mutations);
            state.excludePrimerPairs = [];
            actionsTaken.push(
              `Domesticated insert (${dom.mutationCount} synonymous mutation(s)) to eliminate internal ${state.enzymes.join('/')} site(s).`
            );
            changed = true;
          }
        }
        if (!changed && allowStrategyFallback) {
          state.method = 'nebuilder';
          state.strategyEscalated = true;
          state.escalationReason = `Escalated from restriction_insertion to NEBuilder HiFi because no insert-safe directional enzyme pair was available.`;
          state.excludePrimerPairs = [];
          actionsTaken.push(state.escalationReason);
          changed = true;
        }
      }
    }

    // 4. Golden Gate internal/residual sites & overhang fidelity
    if (codes.has('INTERNAL_TYPE_IIS_SITE') || codes.has('RESIDUAL_TYPE_IIS_SITE')) {
      if (allowDomestication) {
        const dom = Planner.domesticateSequence(
          state.workingInsertSeq,
          [state.ggEnzyme],
          resolveDomesticationOptions()
        );
        if (dom.success && dom.mutationCount > 0) {
          state.workingInsertSeq = dom.domesticatedSequence;
          state.domesticationLog.push(...dom.mutations);
          state.excludePrimerPairs = [];
          actionsTaken.push(
            `Domesticated insert (${dom.mutationCount} synonymous mutation(s)) to remove internal ${state.ggEnzyme} site(s).`
          );
          changed = true;
        }
      }
      if (!changed && state.ggEnzymeIdx + 1 < fallbackGgEnzymes.length) {
        state.ggEnzymeIdx += 1;
        state.ggEnzyme = fallbackGgEnzymes[state.ggEnzymeIdx];
        const nextGeom = Cloning.resolveTypeIIsGeometry(state.ggEnzyme, db);
        state.ggOverhangs = Cloning.getHighFidelityOverhangs(nextGeom.overhangLen, 2);
        state.excludePrimerPairs = [];
        actionsTaken.push(`Switched Golden Gate Type IIS enzyme to ${state.ggEnzyme}.`);
        changed = true;
      }
    }

    if (codes.has('PALINDROMIC_OVERHANG') || codes.has('DUPLICATE_OVERHANG') || codes.has('LOW_GG_FIDELITY')) {
      const curGeom = Cloning.resolveTypeIIsGeometry(state.ggEnzyme, db);
      const pool = curGeom.overhangLen === 3 ? Cloning.HIGH_FIDELITY_3BP_OVERHANGS : Cloning.HIGH_FIDELITY_4BP_OVERHANGS;
      const nextPair = [pool[0], pool[Math.min(5, pool.length - 1)]];
      if (state.ggOverhangs.join(',') !== nextPair.join(',')) {
        state.ggOverhangs = nextPair;
        state.excludePrimerPairs = [];
        actionsTaken.push(`Replaced Golden Gate overhangs with orthogonal high-fidelity pair ${nextPair.join(' / ')}.`);
        changed = true;
      }
    }

    // 5. Overlap Tm or hairpin issues -> adjust homology arm length within protocol bounds or slide junction
    const ovMin = Number.isFinite(state.overlapMin) ? state.overlapMin : 15;
    const ovMax = Number.isFinite(state.overlapMax) ? state.overlapMax : 40;
    if (codes.has('OVERLAP_TM_LOW')) {
      if (state.overlapLength < ovMax) {
        state.overlapLength = Math.min(ovMax, state.overlapLength + 6);
        state.excludePrimerPairs = [];
        actionsTaken.push(`Extended homology overlap arm to ${state.overlapLength} bp to raise junction Tm.`);
        changed = true;
      }
    } else if (codes.has('OVERLAP_TM_HIGH')) {
      if (state.overlapLength > ovMin) {
        state.overlapLength = Math.max(ovMin, state.overlapLength - 4);
        state.excludePrimerPairs = [];
        actionsTaken.push(`Shortened homology overlap arm to ${state.overlapLength} bp to reduce junction Tm.`);
        changed = true;
      }
    }
    if (codes.has('OVERLAP_HAIRPIN_CRITICAL')) {
      state.overlapShift += 6;
      state.overlapLength = Math.min(ovMax, state.overlapLength + 2);
      state.excludePrimerPairs = [];
      actionsTaken.push(`Shifted homology junction by +6 bp (overlap ${state.overlapLength} bp) to break ssDNA hairpin.`);
      changed = true;
    }

    // 6. PCR specificity / primer thermodynamic failures -> exclude bad pair & increase specificity
    if (
      codes.has('OFF_TARGET_AMPLICON') ||
      codes.has('SELF_PRIMING_AMPLICON') ||
      codes.has('HAIRPIN_3P_CRITICAL') ||
      codes.has('HETERODIMER_3P_CRITICAL') ||
      codes.has('SELFDIMER_CRITICAL') ||
      codes.has('TM_MISMATCH_HIGH') ||
      (['nebuilder', 'gibson', 'in_fusion'].includes(state.method) && codes.has('SELFDIMER_MODERATE'))
    ) {
      const vectorDiagFailed = diagnostics.some(
        d =>
          ['OFF_TARGET_AMPLICON', 'SELF_PRIMING_AMPLICON', 'HAIRPIN_3P_CRITICAL', 'HETERODIMER_3P_CRITICAL', 'SELFDIMER_CRITICAL', 'TM_MISMATCH_HIGH'].includes(d.code) &&
          typeof (d.data?.reaction || d.data?.pair) === 'string' &&
          /\(vector PCR\)$/.test(d.data?.reaction || d.data?.pair)
      );
      if (vectorDiagFailed && attempt.vectorPrimers?.forward?.sequence && attempt.vectorPrimers?.reverse?.sequence) {
        const vKey = `${attempt.vectorPrimers.forward.sequence}|${attempt.vectorPrimers.reverse.sequence}`;
        if (!state.excludeVectorPrimerPairs.includes(vKey)) {
          state.excludeVectorPrimerPairs.push(vKey);
          changed = true;
        }
      }
      if ((!vectorDiagFailed || diagnostics.some(d => !/\(vector PCR\)$/.test(String(d.data?.reaction || d.data?.pair || '')))) &&
          attempt.primers?.forward?.sequence && attempt.primers?.reverse?.sequence) {
        const key = `${attempt.primers.forward.sequence}|${attempt.primers.reverse.sequence}`;
        if (!state.excludePrimerPairs.includes(key)) {
          state.excludePrimerPairs.push(key);
          changed = true;
        }
      }
      const isSeamless = ['nebuilder', 'gibson', 'in_fusion'].includes(state.method);
      const severeDimerOrHairpin =
        codes.has('HETERODIMER_3P_CRITICAL') ||
        codes.has('SELFDIMER_CRITICAL') ||
        codes.has('HAIRPIN_3P_CRITICAL') ||
        codes.has('SELFDIMER_MODERATE');
      if (
        isSeamless &&
        severeDimerOrHairpin &&
        state.vectorPreparation === 'pcr' &&
        (state.hasExplicitInsertionPosition || state.hasExplicitFusionOrProtein || state.overlapShift >= 90) &&
        (state.vecLeftOverlapShare === 0 || state.vecRightOverlapShare === 0)
      ) {
        const halfArm = Math.ceil(state.overlapLength / 2);
        if (state.vecLeftOverlapShare === 0) {
          state.vecLeftOverlapShare = halfArm;
        } else {
          state.vecRightOverlapShare = halfArm;
        }
        state.excludePrimerPairs = [];
        state.excludeVectorPrimerPairs = [];
        actionsTaken.push(
          `Rebalanced vector/insert PCR overlap split (${state.vecLeftOverlapShare}/${state.vecRightOverlapShare} bp on vector primers) to resolve primer dimer/hairpin.`
        );
        changed = true;
      } else if (
        isSeamless &&
        severeDimerOrHairpin &&
        !state.hasExplicitInsertionPosition &&
        !state.hasExplicitFusionOrProtein &&
        state.overlapShift < 90
      ) {
        state.overlapShift += 30;
        state.excludePrimerPairs = [];
        state.excludeVectorPrimerPairs = [];
        actionsTaken.push(
          `Shifted seamless insertion junction by +30 bp (total shift ${state.overlapShift} bp) to avoid palindromic/dimer-prone overlap tail.`
        );
        changed = true;
      } else if (codes.has('TM_MISMATCH_HIGH')) {
        const nextMin = Math.max(15, state.minPrimerLength - 2);
        const nextMax = Math.min(36, state.maxPrimerLength + 4);
        const widened = nextMin < state.minPrimerLength || nextMax > state.maxPrimerLength;
        if (widened) {
          state.minPrimerLength = nextMin;
          state.maxPrimerLength = nextMax;
          state.excludePrimerPairs = [];
          state.excludeVectorPrimerPairs = [];
          actionsTaken.push(
            `Widened primer annealing length window to ${state.minPrimerLength}–${state.maxPrimerLength} nt to balance forward/reverse Tm.`
          );
          changed = true;
        } else if (
          vectorDiagFailed &&
          isSeamless &&
          !state.hasExplicitInsertionPosition &&
          !state.hasExplicitFusionOrProtein &&
          state.overlapShift < 90
        ) {
          state.overlapShift += 24;
          state.excludeVectorPrimerPairs = [];
          actionsTaken.push(
            `Shifted vector PCR insertion site by +24 bp (total shift ${state.overlapShift} bp) to balance vector primer Tm.`
          );
          changed = true;
        } else if (changed) {
          actionsTaken.push('Excluded failing primer pair and advanced to next ranked thermodynamic candidate.');
        }
      } else if (codes.has('OFF_TARGET_AMPLICON') && state.minPrimerLength < 30) {
        state.minPrimerLength = Math.min(30, state.minPrimerLength + 2);
        state.maxPrimerLength = Math.max(state.maxPrimerLength, Math.min(34, state.minPrimerLength + 6));
        actionsTaken.push(`Excluded off-target primer pair and raised min annealing length to ${state.minPrimerLength} nt.`);
        changed = true;
      } else if (changed) {
        actionsTaken.push('Excluded failing primer pair and advanced to next ranked thermodynamic candidate.');
      }
    }

    return changed;
  }

  /**
   * Closed-loop multi-part assembly (arbitrary 2+ parts into a vector) using Golden Gate
   * or NEBuilder/Gibson/In-Fusion seamless assembly. Designs PCR primers for every part,
   * independently simulates PCR for every part + multi-part assembly, runs 6-gate
   * verification, and automatically domesticates internal Type IIS sites, rebalances
   * junction overlap splits, or tunes overlap arms until all gates pass.
   */
  static runMultiPart({
    vector,
    parts = [],
    method = 'auto',
    vectorPreparation = 'auto',
    ggEnzyme = null,
    insertionPosition = null,
    overlapLength = null,
    allowDomestication = true,
    allowStrategyFallback = true,
    host = 'ecoli',
    maxIterations = 6,
    targetTm = null,
    minPrimerLength = null,
    maxPrimerLength = null,
    protocols = null,
    signal = null,
    onProgress = null,
    database = null,
  } = {}) {
    if (!Array.isArray(parts) || parts.length < 2) {
      throw new Error('runMultiPart requires at least 2 parts in addition to the vector.');
    }
    const { Cloning, Designer, Planner, Verifier } = this._getDeps();
    const db = database || Cloning.enzymeDatabase();

    const pinned = Planner.deriveProtocolStrategyConstraint(protocols);
    const protoConstraints = Planner.deriveProtocolDesignConstraints(protocols);
    const seamlessMethods = Planner.SEAMLESS_METHODS || ['nebuilder', 'gibson', 'in_fusion'];
    const hasNum = v => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));

    const vecSeq = Cloning.cleanSequence(vector?.sequence || vector, 'Vector');
    const vecTopology = vector?.topology || 'circular';
    const vecFeatures = Array.isArray(vector?.features) ? vector.features.map(f => ({ ...f })) : [];
    const vecName = vector?.name || 'vector';
    const normalizedVecPrep = String(vectorPreparation || 'auto').toLowerCase();
    const useVectorPcr = normalizedVecPrep === 'pcr';

    const workingParts = parts.map((p, idx) => ({
      name: p?.name || `part_${idx + 1}`,
      sequence: Cloning.cleanSequence(p?.sequence || p, `Part ${idx + 1}`),
      features: Array.isArray(p?.features) ? p.features.map(f => ({ ...f })) : [],
      sourceType: p?.sourceType || null,
      pcrTemplate: p?.pcrTemplate || null,
    }));

    const multiPartAllowed = ['golden_gate', ...seamlessMethods];
    let initialMethod;
    let strategySelectionSource = 'auto_ranked';
    if (method && method !== 'auto') {
      initialMethod = method;
      strategySelectionSource = 'explicit_method';
    } else if (pinned && multiPartAllowed.includes(pinned.method)) {
      initialMethod = pinned.method;
      strategySelectionSource = pinned.source === 'turn_reference' ? 'user_protocol_reference' : 'protocol_pinned';
    } else {
      initialMethod = 'golden_gate';
      strategySelectionSource = 'auto_ranked';
    }

    const fallbackGgEnzymes = [ggEnzyme, pinned?.ggEnzyme, 'BsaI', 'BsmBI', 'BbsI', 'PaqCI', 'SapI']
      .filter(Boolean)
      .filter((v, i, arr) => arr.indexOf(v) === i);
    // Prefer a Type IIS enzyme that does not cut the vector backbone >2 times unless explicitly requested
    let initialGgIdx = 0;
    if (!ggEnzyme && !pinned?.ggEnzyme) {
      const cleanIdx = fallbackGgEnzymes.findIndex(
        enz => Cloning.findCuts(vecSeq, [enz], db, { topology: vecTopology }).length <= 2
      );
      if (cleanIdx >= 0) initialGgIdx = cleanIdx;
    }

    const overlapMin = protoConstraints.overlap.min;
    const overlapMax = protoConstraints.overlap.max;
    const effOverlapLength = hasNum(overlapLength)
      ? Number(overlapLength)
      : protoConstraints.overlap.multiPartRecommended;
    const effTargetTm = hasNum(targetTm) ? Number(targetTm) : protoConstraints.primer.targetTmC;
    const effMinPrimerLen = hasNum(minPrimerLength)
      ? Number(minPrimerLength)
      : protoConstraints.primer.minAnnealingLength;
    const effMaxPrimerLen = hasNum(maxPrimerLength)
      ? Number(maxPrimerLength)
      : protoConstraints.primer.maxAnnealingLength;
    const tmConditions = protoConstraints.tmConditions;
    const maxTmDiffC = protoConstraints.primer.maxTmDiffC;
    const fallbackSeamless =
      (Array.isArray(protocols?.assembly?.compatibility?.cloningMethods)
        ? protocols.assembly.compatibility.cloningMethods
            .map(m => String(m).toLowerCase())
            .find(m => seamlessMethods.includes(m))
        : null) || 'nebuilder';

    const vecProfile = Planner.analyzeVector(vecSeq, { topology: vecTopology, features: vecFeatures, database: db });
    const resolvedInsPos = hasNum(insertionPosition)
      ? Number(insertionPosition)
      : vecProfile.mcsRegion
        ? Math.round((vecProfile.mcsRegion.start + vecProfile.mcsRegion.end) / 2)
        : Math.floor(vecSeq.length / 2);
    const nearbyCutter = vecProfile.usableUniqueCutters.find(
      e => Math.abs(e.cutPosition - resolvedInsPos) <= 150
    );
    const hasNearbyUniqueCutter = Boolean(nearbyCutter);
    const autoNeedsVecPcr =
      normalizedVecPrep === 'auto' && seamlessMethods.includes(initialMethod) && !hasNearbyUniqueCutter;

    const protocolCompatibilityWarnings = [];
    const totalEstimatedBp = vecSeq.length + workingParts.reduce((s, p) => s + p.sequence.length, 0);
    if (
      Array.isArray(protoConstraints.assembly.partCountRange) &&
      protoConstraints.assembly.partCountRange.length >= 2 &&
      Number.isFinite(protoConstraints.assembly.partCountRange[1]) &&
      workingParts.length > protoConstraints.assembly.partCountRange[1]
    ) {
      protocolCompatibilityWarnings.push(
        `Part count (${workingParts.length}) exceeds active protocol recommended maximum (${protoConstraints.assembly.partCountRange[1]}).`
      );
    }
    if (
      Number.isFinite(protoConstraints.assembly.maxConstructBp) &&
      totalEstimatedBp > protoConstraints.assembly.maxConstructBp
    ) {
      protocolCompatibilityWarnings.push(
        `Estimated construct size (${totalEstimatedBp} bp) exceeds active protocol recommended limit (${protoConstraints.assembly.maxConstructBp} bp).`
      );
    }

    const junctionCount = workingParts.length + 1;
    const clampedOverlap = Math.max(overlapMin, Math.min(overlapMax, effOverlapLength));
    const initialLeftShares = Array.from({ length: junctionCount }, (_, j) => {
      if (j === 0) return clampedOverlap;
      if (j === junctionCount - 1) return 0;
      return Math.ceil(clampedOverlap / 2);
    });

    const state = {
      method: initialMethod,
      ggEnzymeIdx: initialGgIdx,
      ggEnzyme: fallbackGgEnzymes[initialGgIdx] || 'BsaI',
      insertionPosition: resolvedInsPos,
      hasExplicitInsertionPosition: hasNum(insertionPosition),
      linearizationEnzyme: !useVectorPcr && !autoNeedsVecPcr ? nearbyCutter?.name || null : null,
      insertionShift: 0,
      overlapLength: clampedOverlap,
      junctionOverlapLengths: Array(junctionCount).fill(clampedOverlap),
      junctionLeftShares: initialLeftShares,
      triedJunctionSplits: initialLeftShares.map(s => new Set([s])),
      minPrimerLength: Math.max(15, effMinPrimerLen),
      maxPrimerLength: Math.max(22, effMaxPrimerLen),
      vectorPreparation: useVectorPcr || autoNeedsVecPcr ? 'pcr' : normalizedVecPrep,
      partTargetTms: new Map(workingParts.map(p => [p.name, effTargetTm])),
      taConvergedOnce: false,
      excludeVectorPrimerPairs: [],
      excludePartPrimerPairs: new Map(),
      domesticationLog: [],
      strategyEscalated: false,
      escalationReason: null,
    };
    targetTm = effTargetTm;

    const setJunctionOverlapLength = (j, nextLen) => {
      const oldLen = state.junctionOverlapLengths[j];
      const oldShare = state.junctionLeftShares[j];
      state.junctionOverlapLengths[j] = nextLen;
      if (j === 0 && oldShare === oldLen) {
        state.junctionLeftShares[j] = nextLen;
      } else if (j === junctionCount - 1 && oldShare === 0) {
        state.junctionLeftShares[j] = 0;
      } else {
        state.junctionLeftShares[j] = Math.max(0, Math.min(nextLen, Math.round((oldShare / Math.max(1, oldLen)) * nextLen)));
      }
      state.triedJunctionSplits[j] = new Set([state.junctionLeftShares[j]]);
    };

    const scoreQuickReaction = (seq, leftFlank, rightFlank, reactionTargetTm, isVector = false) => {
      try {
        const opts = isVector
          ? {
              method: 'pcr',
              forwardTail: leftFlank,
              reverseTail: rightFlank,
              targetTm: reactionTargetTm,
              minPrimerLength: state.minPrimerLength,
              maxPrimerLength: state.maxPrimerLength,
              ...(maxTmDiffC ? { maxTmDiffC } : {}),
              topN: 1,
              maxEndCandidates: 4,
              ...(tmConditions ? { conditions: tmConditions } : {}),
              ...(protocols?.pcr ? { pcrProtocol: protocols.pcr } : {}),
            }
          : {
              method: state.method,
              vectorLeftFlank: leftFlank,
              vectorRightFlank: rightFlank,
              targetTm: reactionTargetTm,
              minPrimerLength: state.minPrimerLength,
              maxPrimerLength: state.maxPrimerLength,
              ...(maxTmDiffC ? { maxTmDiffC } : {}),
              topN: 1,
              maxEndCandidates: 4,
              ...(tmConditions ? { conditions: tmConditions } : {}),
              ...(protocols?.pcr ? { pcrProtocol: protocols.pcr } : {}),
            };
        const res = Designer.designCloningPrimers(seq, opts);
        const bestPair = res?.best;
        if (!bestPair) return 1000;
        let pen = 0;
        const hd = bestPair.heteroDimer;
        if (hd?.flagged) pen += hd.involves3Prime && hd.deltaG < -6.5 ? 200 : 25;
        for (const side of [bestPair.forward, bestPair.reverse]) {
          if (side?.hairpin?.flagged) pen += side.hairpin.involves3Prime && side.hairpin.deltaG < -3.5 ? 200 : 20;
          if (side?.selfDimer?.flagged) {
            if (side.selfDimer.involves3Prime && side.selfDimer.deltaG < -6.5) pen += 200;
            else if (side.selfDimer.deltaG < -9.5) pen += 20;
          }
          if (side?.repeats?.longestRun?.length > 5) pen += 10;
        }
        const warnTmLimit = Number.isFinite(Number(maxTmDiffC)) && Number(maxTmDiffC) > 0 ? Number(maxTmDiffC) : 3;
        if (bestPair.tmDifference > warnTmLimit) pen += 15;
        return pen + (bestPair.designScore || 0) * 0.01;
      } catch {
        return 1000;
      }
    };

    const scoreOverlapWindow = ovSeq => {
      if (!ovSeq) return 1000;
      let pen = 0;
      const tm = Designer.calculateTm(ovSeq, tmConditions || {});
      if (tm < 45) pen += 200;
      else if (tm < 48 || tm > 72) pen += 25;
      const hp = Designer.calculateHairpin(ovSeq, tmConditions || {});
      if (hp?.flagged) pen += hp.deltaG < -4.0 ? 200 : 25;
      return pen;
    };

    const evaluateJunctionSplitCandidate = (j, candLeftShare, linVecRaw) => {
      const L = state.junctionOverlapLengths[j];
      const leftShare = Math.max(0, Math.min(L, candLeftShare));
      const rightShare = L - leftShare;
      const getShare = idx => (idx === j ? leftShare : state.junctionLeftShares[idx]);

      const ovLeft =
        leftShare > 0
          ? j === 0
            ? linVecRaw.slice(-leftShare)
            : workingParts[j - 1].sequence.slice(-leftShare)
          : '';
      const ovRight =
        rightShare > 0
          ? j === junctionCount - 1
            ? linVecRaw.slice(0, rightShare)
            : workingParts[j].sequence.slice(0, rightShare)
          : '';
      let totalScore = scoreOverlapWindow(ovLeft + ovRight);

      const scorePartIdx = idx => {
        if (idx < 0) {
          const l0 = state.junctionOverlapLengths[0];
          const lN = state.junctionOverlapLengths[junctionCount - 1];
          const v0 = Math.max(0, l0 - getShare(0));
          const vN = Math.max(0, Math.min(lN, getShare(junctionCount - 1)));
          const fTail = vN > 0 ? workingParts[workingParts.length - 1].sequence.slice(-vN) : '';
          const rTail = v0 > 0 ? Cloning.reverseComplement(workingParts[0].sequence.slice(0, v0)) : '';
          return scoreQuickReaction(linVecRaw, fTail, rTail, targetTm, true);
        }
        const p = workingParts[idx];
        const lArm = state.junctionOverlapLengths[idx];
        const rArm = state.junctionOverlapLengths[idx + 1];
        const lS = Math.max(0, Math.min(lArm, getShare(idx)));
        const rS = Math.max(0, Math.min(rArm, rArm - getShare(idx + 1)));
        const lFlank = lS > 0 ? (idx === 0 ? linVecRaw.slice(-lS) : workingParts[idx - 1].sequence.slice(-lS)) : '';
        const rFlank = rS > 0 ? (idx === workingParts.length - 1 ? linVecRaw.slice(0, rS) : workingParts[idx + 1].sequence.slice(0, rS)) : '';
        return scoreQuickReaction(p.sequence, lFlank, rFlank, state.partTargetTms.get(p.name) ?? targetTm, false);
      };

      const leftSide = j === 0 ? -1 : j - 1;
      const rightSide = j === junctionCount - 1 ? -1 : j;
      if (leftSide >= 0 || state.vectorPreparation === 'pcr') totalScore += scorePartIdx(leftSide);
      if (rightSide >= 0 || state.vectorPreparation === 'pcr') totalScore += scorePartIdx(rightSide);
      return totalScore;
    };

    const findBestJunctionSplit = (junctionIndices, touchedJunctions, linVecRaw) => {
      let bestChoice = null;
      for (const j of junctionIndices) {
        if (j < 0 || j >= junctionCount || touchedJunctions.has(j)) continue;
        const adjustable = (j > 0 && j < junctionCount - 1) || state.vectorPreparation === 'pcr';
        if (!adjustable) continue;
        const L = state.junctionOverlapLengths[j];
        const currentScore = evaluateJunctionSplitCandidate(j, state.junctionLeftShares[j], linVecRaw);
        const candidates = [
          0,
          L,
          Math.max(0, Math.round(L * 0.25)),
          Math.min(L, Math.round(L * 0.75)),
          Math.ceil(L / 2),
        ].filter((v, idx, arr) => arr.indexOf(v) === idx && !state.triedJunctionSplits[j].has(v));
        for (const candShare of candidates) {
          const score = evaluateJunctionSplitCandidate(j, candShare, linVecRaw);
          const improvement = currentScore - score;
          if (
            !bestChoice ||
            score < bestChoice.score ||
            (score === bestChoice.score && improvement > bestChoice.improvement)
          ) {
            bestChoice = { j, leftShare: candShare, rightShare: L - candShare, score, currentScore, improvement };
          }
        }
      }
      return bestChoice;
    };

    const isTailDrivenPrimerIssue = (pairObj, diagCode) => {
      const fTail = pairObj?.forward?.fivePrimeTail || '';
      const rTail = pairObj?.reverse?.fivePrimeTail || '';
      if (!fTail && !rTail) return false;
      if (diagCode === 'HETERODIMER_3P_CRITICAL' && fTail && rTail) {
        if (Designer.calculateDimer(fTail, rTail, tmConditions || {})?.flagged) return true;
      }
      if (diagCode === 'SELFDIMER_CRITICAL' || diagCode === 'SELFDIMER_MODERATE') {
        if (fTail && Designer.calculateDimer(fTail, fTail, tmConditions || {})?.flagged) return true;
        if (rTail && Designer.calculateDimer(rTail, rTail, tmConditions || {})?.flagged) return true;
      }
      if (diagCode === 'HAIRPIN_3P_CRITICAL') {
        if (fTail && Designer.calculateHairpin(fTail, tmConditions || {})?.flagged) return true;
        if (rTail && Designer.calculateHairpin(rTail, tmConditions || {})?.flagged) return true;
      }
      return false;
    };

    const buildMultiPartCdsTargets = construct => {
      const targets = [];
      for (const p of workingParts) {
        const origin1 = this._findSequenceOrigin1(construct.sequence, p.sequence, construct.topology === 'circular');
        if (!Number.isFinite(origin1)) continue;
        const codingFeatures = this._extractCodingFeatures(p.features, p.sequence.length);
        if (codingFeatures.length > 0) {
          for (const f of codingFeatures) {
            targets.push({
              name: f.name,
              cdsStart: origin1 + f.start - 1,
              cdsEnd: origin1 + f.end - 1,
              strand: f.strand,
            });
          }
        } else if (this._looksLikeSingleCds(p.sequence)) {
          targets.push({
            name: p.name,
            cdsStart: origin1,
            cdsEnd: origin1 + p.sequence.length - 1,
            strand: 1,
          });
        }
      }
      return targets.length > 0 ? targets : null;
    };

    const vecPcrLabel = `${vecName} (vector PCR)`;
    const partAttemptCache = new Map();
    const vecAttemptCache = new Map();
    const iterations = [];
    let best = null;
    let lastFailure = null;
    let initialPenaltyScore = null;
    const defaultCap = Math.max(6, Math.min(12, 4 + workingParts.length));
    const cap = Math.max(1, Math.min(16, Number(maxIterations) || defaultCap));

    for (let iter = 1; iter <= cap; iter++) {
      signal?.throwIfAborted?.();
      try {
        onProgress?.({ stage: 'design_and_optimize', iteration: iter, maxIterations: cap, method: state.method });
      } catch {
        /* ignore progress callback errors */
      }
      const actionsTaken = [];
      let attempt;

      try {
        const pos0 = ((state.insertionPosition - 1 + state.insertionShift) % vecSeq.length + vecSeq.length) % vecSeq.length;
        const linVecRawDefault =
          vecTopology === 'circular' ? vecSeq.slice(pos0) + vecSeq.slice(0, pos0) : vecSeq;
        let currentLinVecRaw = linVecRawDefault;
        const partPrimers = [];
        const partPcrResults = [];
        let vectorPrimers = null;
        let vectorPcr = null;
        const simulatedParts = [];

        if (state.method === 'golden_gate') {
          const enzyme = Cloning.resolveEnzyme(state.ggEnzyme, db);
          const geom = Cloning.resolveTypeIIsGeometry(enzyme, db);
          const overhangs = Cloning.getHighFidelityOverhangs(geom.overhangLen, junctionCount);
          const adapterInfo = this._buildTypeIIsAdapters(enzyme, overhangs[0], overhangs[junctionCount - 1], db, Cloning);

          if (state.vectorPreparation === 'pcr') {
            const vecPrep = this._prepareVectorByPcr({
              vecSeq,
              vecTopology,
              vecFeatures,
              vecName,
              pos0,
              forwardTail: adapterInfo.leftAdapter,
              reverseTail: Cloning.reverseComplement(adapterInfo.rightAdapter),
              targetTm,
              minPrimerLength: state.minPrimerLength,
              maxPrimerLength: state.maxPrimerLength,
              maxTmDiffC,
              excludePairKeys: state.excludeVectorPrimerPairs,
              tmConditions,
              pcrProtocol: protocols?.pcr || null,
              Cloning,
              Designer,
            });
            vectorPrimers = vecPrep.vectorPrimers;
            vectorPcr = vecPrep.vectorPcr;
            simulatedParts.push({
              name: `${vecName}_acceptor`,
              sequence: vecPrep.linearizedVec,
              topology: 'linear',
              features: vecPrep.mappedFeatures,
            });
          } else {
            const linVec = vecSeq.slice(pos0) + vecSeq.slice(0, pos0);
            simulatedParts.push({
              name: `${vecName}_acceptor`,
              sequence: adapterInfo.leftAdapter + linVec + adapterInfo.rightAdapter,
              topology: 'linear',
              features: Cloning._mapFeaturesToFragment(
                vecFeatures,
                vecSeq.length,
                pos0,
                vecSeq.length,
                true,
                adapterInfo.leftAdapter.length
              ).mapped,
            });
          }

          for (let i = 0; i < workingParts.length; i++) {
            const p = workingParts[i];
            const excludePairKeys = state.excludePartPrimerPairs.get(p.name) || [];
            const designed = Designer.designCloningPrimers(p.sequence, {
              method: 'golden_gate',
              typeIIsRecognition: enzyme.recognition,
              spacer: adapterInfo.spacer,
              spacerLength: geom.spacerLen,
              leftOverhang: overhangs[i],
              rightOverhang: overhangs[i + 1],
              targetTm: state.partTargetTms.get(p.name) ?? targetTm,
              minPrimerLength: state.minPrimerLength,
              maxPrimerLength: state.maxPrimerLength,
              ...(maxTmDiffC ? { maxTmDiffC } : {}),
              excludePairKeys,
              ...(tmConditions ? { conditions: tmConditions } : {}),
              ...(protocols?.pcr ? { pcrProtocol: protocols.pcr } : {}),
            });
            if (!designed.best) throw new Error(`Could not design Golden Gate primers for part "${p.name}".`);
            const tmpl = p.pcrTemplate?.sequence
              ? {
                  sequence: p.pcrTemplate.sequence,
                  topology: p.pcrTemplate.topology || 'linear',
                  chromosome: p.pcrTemplate.name || p.name,
                  features: p.pcrTemplate.features || p.features,
                }
              : { sequence: p.sequence, topology: 'linear', chromosome: p.name, features: p.features };
            const pcr = Cloning.pcr(
              {
                forward: designed.best.forward.sequence,
                reverse: designed.best.reverse.sequence,
                forwardTail: designed.best.forward.fivePrimeTail,
                reverseTail: designed.best.reverse.fivePrimeTail,
              },
              { ...tmpl, ...(tmConditions ? { bindingStringency: tmConditions } : {}) }
            );
            partPrimers.push({ part: p.name, ...designed.best });
            partPcrResults.push({ label: p.name, pcrResult: pcr });
            simulatedParts.push({
              name: p.name,
              sequence: pcr.sequence,
              topology: 'linear',
              features: pcr.features.length
                ? pcr.features
                : [{ type: 'misc_feature', name: p.name, start: 1, end: pcr.sequence.length, strand: 1 }],
            });
          }

          const construct = Cloning.goldenGate({ enzyme: enzyme.name, topology: 'circular', parts: simulatedParts });
          const allPcrResults = vectorPcr
            ? [{ label: vecPcrLabel, pcrResult: vectorPcr }, ...partPcrResults]
            : partPcrResults;
          const allPrimerPairs = [
            ...(vectorPrimers
              ? [{ label: vecPcrLabel, forward: vectorPrimers.forward, reverse: vectorPrimers.reverse }]
              : []),
            ...partPrimers.map(pp => ({ label: pp.part, forward: pp.forward, reverse: pp.reverse })),
          ];
          const verification = Verifier.verify({
            construct,
            method: 'golden_gate',
            vector: { sequence: vecSeq, topology: vecTopology },
            expectedTopology: 'circular',
            enzymes: [enzyme.name],
            cdsTargets: buildMultiPartCdsTargets(construct),
            pcrResults: allPcrResults,
            primerPairs: allPrimerPairs,
            tmConditions,
            maxTmDiffC,
            database: db,
          });
          attempt = { construct, partPrimers, partPcrResults, vectorPrimers, vectorPcr, verification };
        } else {
          let linVec;
          let vecMappedFeatures;
          if (state.vectorPreparation === 'pcr') {
            currentLinVecRaw = linVecRawDefault;
            const vec0Share = Math.max(0, state.junctionOverlapLengths[0] - state.junctionLeftShares[0]);
            const vecNShare = Math.max(
              0,
              Math.min(state.junctionOverlapLengths[junctionCount - 1], state.junctionLeftShares[junctionCount - 1])
            );
            const vecForwardTail = vecNShare > 0 ? workingParts[workingParts.length - 1].sequence.slice(-vecNShare) : '';
            const vecReverseTail =
              vec0Share > 0 ? Cloning.reverseComplement(workingParts[0].sequence.slice(0, vec0Share)) : '';
            const vecCacheKey = `${state.method}|${pos0}|${vecForwardTail}|${vecReverseTail}|${targetTm}|${state.minPrimerLength}|${state.maxPrimerLength}|${state.excludeVectorPrimerPairs.join(',')}`;
            let vecPrep = vecAttemptCache.get(vecCacheKey);
            if (!vecPrep) {
              vecPrep = this._prepareVectorByPcr({
                vecSeq,
                vecTopology,
                vecFeatures,
                vecName,
                pos0,
                forwardTail: vecForwardTail,
                reverseTail: vecReverseTail,
                targetTm,
                minPrimerLength: state.minPrimerLength,
                maxPrimerLength: state.maxPrimerLength,
                maxTmDiffC,
                excludePairKeys: state.excludeVectorPrimerPairs,
                tmConditions,
                pcrProtocol: protocols?.pcr || null,
                Cloning,
                Designer,
              });
              vecAttemptCache.set(vecCacheKey, vecPrep);
            }
            vectorPrimers = vecPrep.vectorPrimers;
            vectorPcr = vecPrep.vectorPcr;
            linVec = vecPrep.linearizedVec;
            vecMappedFeatures = vecPrep.mappedFeatures;
          } else if (
            state.linearizationEnzyme &&
            state.insertionShift === 0 &&
            !state.hasExplicitInsertionPosition &&
            vecTopology === 'circular'
          ) {
            try {
              const singleDig = Cloning.digest(vecSeq, [state.linearizationEnzyme], {
                topology: vecTopology,
                features: vecFeatures,
                database: db,
              });
              const fragSeq =
                singleDig?.fragments?.length === 1
                  ? singleDig.fragments[0]?.top || singleDig.fragments[0]?.sequence
                  : null;
              if (fragSeq) {
                linVec = fragSeq;
                vecMappedFeatures = singleDig.fragments[0].features || [];
              }
            } catch {
              linVec = null;
            }
            if (!linVec) {
              linVec = linVecRawDefault;
              vecMappedFeatures = Cloning._mapFeaturesToFragment(vecFeatures, vecSeq.length, pos0, vecSeq.length, true, 0).mapped;
            }
            currentLinVecRaw = linVec;
          } else {
            linVec = linVecRawDefault;
            vecMappedFeatures = Cloning._mapFeaturesToFragment(vecFeatures, vecSeq.length, pos0, vecSeq.length, true, 0).mapped;
            currentLinVecRaw = linVec;
          }
          simulatedParts.push({
            name: vecName,
            sequence: linVec,
            topology: 'linear',
            features: vecMappedFeatures,
          });

          // Per-junction adaptive overlap lengths and splits prevent AT/GC oscillation and internal tail dimers
          for (let i = 0; i < workingParts.length; i++) {
            const p = workingParts[i];
            const excludePairKeys = state.excludePartPrimerPairs.get(p.name) || [];
            const leftArm = state.junctionOverlapLengths[i];
            const rightArm = state.junctionOverlapLengths[i + 1];
            const leftShare = Math.max(0, Math.min(leftArm, state.junctionLeftShares[i]));
            const rightShare = Math.max(0, Math.min(rightArm, rightArm - state.junctionLeftShares[i + 1]));
            const leftFlank =
              leftShare > 0
                ? i === 0
                  ? currentLinVecRaw.slice(-leftShare)
                  : workingParts[i - 1].sequence.slice(-leftShare)
                : '';
            const rightFlank =
              rightShare > 0
                ? i === workingParts.length - 1
                  ? currentLinVecRaw.slice(0, rightShare)
                  : workingParts[i + 1].sequence.slice(0, rightShare)
                : '';
            const partTargetTm = state.partTargetTms.get(p.name) ?? targetTm;
            const partCacheKey = `${state.method}|${i}|${p.name}|${p.sequence.length}|${leftFlank}|${rightFlank}|${partTargetTm}|${state.minPrimerLength}|${state.maxPrimerLength}|${excludePairKeys.join(',')}`;
            let cachedPart = partAttemptCache.get(partCacheKey);
            if (!cachedPart) {
              const designed = Designer.designCloningPrimers(p.sequence, {
                method: state.method,
                vectorLeftFlank: leftFlank,
                vectorRightFlank: rightFlank,
                targetTm: partTargetTm,
                minPrimerLength: state.minPrimerLength,
                maxPrimerLength: state.maxPrimerLength,
                ...(maxTmDiffC ? { maxTmDiffC } : {}),
                excludePairKeys,
                ...(tmConditions ? { conditions: tmConditions } : {}),
                ...(protocols?.pcr ? { pcrProtocol: protocols.pcr } : {}),
              });
              if (!designed.best) throw new Error(`Could not design ${state.method} primers for part "${p.name}".`);
              const tmpl = p.pcrTemplate?.sequence
                ? {
                    sequence: p.pcrTemplate.sequence,
                    topology: p.pcrTemplate.topology || 'linear',
                    chromosome: p.pcrTemplate.name || p.name,
                    features: p.pcrTemplate.features || p.features,
                  }
                : { sequence: p.sequence, topology: 'linear', chromosome: p.name, features: p.features };
              const pcr = Cloning.pcr(
                {
                  forward: designed.best.forward.sequence,
                  reverse: designed.best.reverse.sequence,
                  forwardTail: designed.best.forward.fivePrimeTail,
                  reverseTail: designed.best.reverse.fivePrimeTail,
                },
                { ...tmpl, ...(tmConditions ? { bindingStringency: tmConditions } : {}) }
              );
              cachedPart = { best: designed.best, pcr };
              partAttemptCache.set(partCacheKey, cachedPart);
            }
            const { best: designedBest, pcr } = cachedPart;
            partPrimers.push({ part: p.name, ...designedBest });
            partPcrResults.push({ label: p.name, pcrResult: pcr });
            simulatedParts.push({
              name: p.name,
              sequence: pcr.sequence,
              topology: 'linear',
              features: pcr.features.length
                ? pcr.features
                : [{ type: 'misc_feature', name: p.name, start: 1, end: pcr.sequence.length, strand: 1 }],
            });
          }

          const minArm = Math.min(...state.junctionOverlapLengths);
          const construct = Cloning.overlapAssembly(simulatedParts, {
            minOverlap: Math.min(18, minArm),
            topology: 'circular',
            method: state.method,
          });
          const allPcrResults = vectorPcr
            ? [{ label: vecPcrLabel, pcrResult: vectorPcr }, ...partPcrResults]
            : partPcrResults;
          const allPrimerPairs = [
            ...(vectorPrimers
              ? [{ label: vecPcrLabel, forward: vectorPrimers.forward, reverse: vectorPrimers.reverse }]
              : []),
            ...partPrimers.map(pp => ({ label: pp.part, forward: pp.forward, reverse: pp.reverse })),
          ];
          const verification = Verifier.verify({
            construct,
            method: state.method,
            vector: { sequence: vecSeq, topology: vecTopology },
            expectedTopology: 'circular',
            cdsTargets: buildMultiPartCdsTargets(construct),
            pcrResults: allPcrResults,
            primerPairs: allPrimerPairs,
            tmConditions,
            maxTmDiffC,
            database: db,
          });
          attempt = { construct, partPrimers, partPcrResults, vectorPrimers, vectorPcr, verification };
        }
      } catch (err) {
        const dirtyParts =
          state.method === 'golden_gate'
            ? workingParts.filter(
                p => Cloning.findCuts(p.sequence, [state.ggEnzyme], db, { topology: 'linear' }).length > 0
              )
            : [];
        const vecDirty =
          state.method === 'golden_gate' &&
          Cloning.findCuts(vecSeq, [state.ggEnzyme], db, { topology: vecTopology }).length > 2;
        const code = dirtyParts.length > 0 || vecDirty ? 'INTERNAL_TYPE_IIS_SITE' : 'SIMULATION_ERROR';
        attempt = {
          construct: null,
          partPrimers: [],
          partPcrResults: [],
          vectorPrimers: null,
          vectorPcr: null,
          verification: {
            status: 'fail',
            passed: false,
            failCount: 1,
            warnCount: 0,
            passCount: 0,
            penaltyScore: 200,
            checks: [],
            diagnostics: [{ code, severity: 'fail', message: err.message, data: { dirtyParts: dirtyParts.map(p => p.name), vecDirty } }],
          },
        };
      }

      if (!attempt.construct) lastFailure = attempt.verification;
      if (initialPenaltyScore === null && Number.isFinite(attempt.verification?.penaltyScore)) {
        initialPenaltyScore = attempt.verification.penaltyScore;
      }
      if (attempt.construct && this._isBetterOutcome(attempt, best)) {
        best = { ...attempt, method: state.method };
      }

      const codes = new Set(attempt.verification.diagnostics.map(d => d.code));
      if (attempt.verification.passed && attempt.verification.warnCount === 0) {
        iterations.push({
          iteration: iter,
          method: state.method,
          status: 'pass',
          failCount: 0,
          warnCount: 0,
          diagnostics: [],
          actionsTaken: ['Converged.'],
        });
        break;
      }

      let repaired = false;
      if ((codes.has('INTERNAL_TYPE_IIS_SITE') || codes.has('RESIDUAL_TYPE_IIS_SITE')) && state.method === 'golden_gate') {
        const vecDirty = Cloning.findCuts(vecSeq, [state.ggEnzyme], db, { topology: vecTopology }).length > 2;
        if (allowDomestication && !vecDirty) {
          // Stage candidate domestications transactionally: only commit edits if ALL dirty
          // parts for this enzyme can be cleanly domesticated (never mutating a coding part
          // when a sibling non-coding promoter/terminator still forces an enzyme switch).
          const dirtyParts = workingParts.filter(
            p => Cloning.findCuts(p.sequence, [state.ggEnzyme], db, { topology: 'linear' }).length > 0
          );
          const staged = [];
          let allDirtyCleaned = dirtyParts.length > 0;
          for (const p of dirtyParts) {
            const domOpts = this._resolveDomesticationOptions(p.sequence, p.features, p.sourceType, false, host, db);
            const dom = Planner.domesticateSequence(p.sequence, [state.ggEnzyme], domOpts);
            if (dom.success && dom.mutationCount > 0) {
              staged.push({ part: p, dom });
            } else {
              allDirtyCleaned = false;
              break;
            }
          }
          if (allDirtyCleaned && staged.length > 0) {
            for (const { part: p, dom } of staged) {
              p.sequence = dom.domesticatedSequence;
              state.domesticationLog.push(...dom.mutations.map(m => ({ part: p.name, ...m })));
              actionsTaken.push(`Domesticated coding part "${p.name}" (${dom.mutationCount} silent mutation(s) for ${state.ggEnzyme}).`);
            }
            repaired = true;
          }
        }
        // Try switching to an alternative Type IIS enzyme (e.g., BsmBI/BbsI/PaqCI/SapI) before escalating away from Golden Gate
        if (!repaired && state.ggEnzymeIdx + 1 < fallbackGgEnzymes.length) {
          state.ggEnzymeIdx += 1;
          state.ggEnzyme = fallbackGgEnzymes[state.ggEnzymeIdx];
          state.excludePartPrimerPairs.clear();
          state.excludeVectorPrimerPairs = [];
          actionsTaken.push(`Switched multi-part Golden Gate Type IIS enzyme to ${state.ggEnzyme} (protecting non-coding/vector sequences).`);
          repaired = true;
        }
        if (!repaired && allowStrategyFallback) {
          state.method = fallbackSeamless;
          if (normalizedVecPrep === 'auto' && !hasNearbyUniqueCutter) state.vectorPreparation = 'pcr';
          state.strategyEscalated = true;
          state.escalationReason = `Escalated multi-part assembly from Golden Gate to ${fallbackSeamless}.`;
          actionsTaken.push(state.escalationReason);
          repaired = true;
        }
      }

      // Per-junction overlap length refinement (avoids global oscillation between AT-rich and GC-rich junctions)
      const partNamesOrder = [vecName, ...workingParts.map(p => p.name)];
      const resolveJunctionIndex = junction => {
        if (!junction) return -1;
        const fromIdx = partNamesOrder.indexOf(junction.from);
        const toIdx = partNamesOrder.indexOf(junction.to);
        if (fromIdx === 0 && toIdx === 1) return 0;
        if (fromIdx === partNamesOrder.length - 1 && toIdx === 0) return junctionCount - 1;
        if (fromIdx >= 1 && toIdx === fromIdx + 1) return fromIdx;
        return -1;
      };

      const repairPos0 = ((state.insertionPosition - 1 + state.insertionShift) % vecSeq.length + vecSeq.length) % vecSeq.length;
      const repairLinVecRaw =
        vecTopology === 'circular' ? vecSeq.slice(repairPos0) + vecSeq.slice(0, repairPos0) : vecSeq;
      const touchedJunctions = new Set();

      const applyJunctionSplit = (choice, reasonLabel) => {
        state.junctionLeftShares[choice.j] = choice.leftShare;
        state.triedJunctionSplits[choice.j].add(choice.leftShare);
        touchedJunctions.add(choice.j);
        const leftName = choice.j === 0 ? vecName : workingParts[choice.j - 1].name;
        const rightName = choice.j === junctionCount - 1 ? vecName : workingParts[choice.j].name;
        if (choice.j === 0 || choice.j === junctionCount - 1) {
          state.excludeVectorPrimerPairs = [];
        }
        if (choice.j > 0) state.excludePartPrimerPairs.delete(workingParts[choice.j - 1].name);
        if (choice.j < junctionCount - 1) state.excludePartPrimerPairs.delete(workingParts[choice.j].name);
        actionsTaken.push(
          `Rebalanced junction #${choice.j + 1} (${leftName} → ${rightName}) overlap split to ${choice.leftShare}/${choice.rightShare} bp (${reasonLabel}).`
        );
      };

      const resetVectorJunctionSplits = () => {
        state.junctionLeftShares[0] = state.junctionOverlapLengths[0];
        state.junctionLeftShares[junctionCount - 1] = 0;
        state.triedJunctionSplits[0] = new Set([state.junctionLeftShares[0]]);
        state.triedJunctionSplits[junctionCount - 1] = new Set([state.junctionLeftShares[junctionCount - 1]]);
      };

      for (const d of attempt.verification.diagnostics) {
        if (d.code === 'OVERLAP_TM_LOW') {
          const jIdx = resolveJunctionIndex(d.data?.junction);
          const targets = jIdx >= 0 ? [jIdx] : state.junctionOverlapLengths.map((_, idx) => idx);
          for (const idx of targets) {
            if (state.junctionOverlapLengths[idx] < overlapMax) {
              setJunctionOverlapLength(idx, Math.min(overlapMax, state.junctionOverlapLengths[idx] + 4));
              touchedJunctions.add(idx);
              actionsTaken.push(`Extended junction #${idx + 1} overlap arm to ${state.junctionOverlapLengths[idx]} bp.`);
              repaired = true;
            } else if (seamlessMethods.includes(state.method)) {
              const splitChoice = findBestJunctionSplit([idx], touchedJunctions, repairLinVecRaw);
              if (splitChoice && splitChoice.improvement > 0) {
                applyJunctionSplit(splitChoice, 'raise overlap Tm');
                repaired = true;
              } else if ((idx === 0 || idx === junctionCount - 1) && !state.hasExplicitInsertionPosition && state.insertionShift < 120) {
                state.insertionShift += 12;
                state.excludeVectorPrimerPairs = [];
                resetVectorJunctionSplits();
                touchedJunctions.add(0);
                touchedJunctions.add(junctionCount - 1);
                actionsTaken.push(`Shifted seamless insertion junction by +12 bp to raise vector junction overlap Tm.`);
                repaired = true;
              }
            }
          }
        } else if (d.code === 'OVERLAP_TM_HIGH') {
          const jIdx = resolveJunctionIndex(d.data?.junction);
          const targets = jIdx >= 0 ? [jIdx] : state.junctionOverlapLengths.map((_, idx) => idx);
          for (const idx of targets) {
            if (state.junctionOverlapLengths[idx] > overlapMin) {
              setJunctionOverlapLength(idx, Math.max(overlapMin, state.junctionOverlapLengths[idx] - 4));
              touchedJunctions.add(idx);
              actionsTaken.push(`Shortened junction #${idx + 1} overlap arm to ${state.junctionOverlapLengths[idx]} bp.`);
              repaired = true;
            } else if (seamlessMethods.includes(state.method)) {
              const splitChoice = findBestJunctionSplit([idx], touchedJunctions, repairLinVecRaw);
              if (splitChoice && splitChoice.improvement > 0) {
                applyJunctionSplit(splitChoice, 'lower overlap Tm');
                repaired = true;
              }
            }
          }
        } else if (d.code === 'OVERLAP_HAIRPIN_CRITICAL') {
          const jIdx = resolveJunctionIndex(d.data?.junction);
          const targetIdx = jIdx >= 0 ? jIdx : 0;
          const isVecJunction = targetIdx === 0 || targetIdx === junctionCount - 1;
          const splitChoice =
            seamlessMethods.includes(state.method) && (!isVecJunction || state.hasExplicitInsertionPosition)
              ? findBestJunctionSplit([targetIdx], touchedJunctions, repairLinVecRaw)
              : null;
          if (splitChoice && splitChoice.improvement > 0) {
            applyJunctionSplit(splitChoice, 'break overlap hairpin');
            repaired = true;
          } else {
            if (isVecJunction && !state.hasExplicitInsertionPosition) {
              state.insertionShift += 6;
              state.excludeVectorPrimerPairs = [];
              resetVectorJunctionSplits();
            }
            setJunctionOverlapLength(targetIdx, Math.min(overlapMax, state.junctionOverlapLengths[targetIdx] + 4));
            touchedJunctions.add(targetIdx);
            actionsTaken.push(
              `Adjusted junction #${targetIdx + 1} (overlap ${state.junctionOverlapLengths[targetIdx]} bp${isVecJunction && !state.hasExplicitInsertionPosition ? ', vector shift +6 bp' : ''}) to break overlap hairpin.`
            );
            repaired = true;
          }
        }
      }

      const primerFailureCodes = new Set([
        'OFF_TARGET_AMPLICON',
        'SELF_PRIMING_AMPLICON',
        'HAIRPIN_3P_CRITICAL',
        'HETERODIMER_3P_CRITICAL',
        'SELFDIMER_CRITICAL',
        'TM_MISMATCH_HIGH',
        ...(seamlessMethods.includes(state.method) ? ['SELFDIMER_MODERATE'] : []),
      ]);
      const primerDiags = attempt.verification.diagnostics.filter(d => primerFailureCodes.has(d.code));
      if (primerDiags.length > 0) {
        let excludedAny = false;
        const splitRepairedLabels = new Set();
        const tmMismatchDiags = primerDiags.filter(d => d.code === 'TM_MISMATCH_HIGH');
        if (tmMismatchDiags.length > 0) {
          const nextMin = Math.max(15, state.minPrimerLength - 2);
          const nextMax = Math.min(36, state.maxPrimerLength + 4);
          if (nextMin < state.minPrimerLength || nextMax > state.maxPrimerLength) {
            state.minPrimerLength = nextMin;
            state.maxPrimerLength = nextMax;
            state.excludeVectorPrimerPairs = [];
            state.excludePartPrimerPairs.clear();
            actionsTaken.push(
              `Widened primer annealing length window to ${state.minPrimerLength}–${state.maxPrimerLength} nt to balance forward/reverse Tm.`
            );
            repaired = true;
          }
          for (const d of tmMismatchDiags) {
            const targetLabel = d.data?.reaction || d.data?.pair || null;
            if (targetLabel === vecPcrLabel && !state.hasExplicitInsertionPosition && !repaired) {
              state.insertionShift += 24;
              state.excludeVectorPrimerPairs = [];
              actionsTaken.push(`Shifted vector PCR insertion site by +24 bp to balance vector primer Tm.`);
              repaired = true;
            } else if (targetLabel && targetLabel !== vecPcrLabel) {
              const matched = (attempt.partPrimers || []).find(pp => pp.part === targetLabel);
              if (matched?.forward?.tm && matched?.reverse?.tm) {
                const midpoint = Number(((matched.forward.tm + matched.reverse.tm) / 2).toFixed(1));
                const prevTarget = state.partTargetTms.get(targetLabel) ?? targetTm;
                if (Math.abs(midpoint - prevTarget) >= 1.0) {
                  state.partTargetTms.set(targetLabel, midpoint);
                  state.excludePartPrimerPairs.delete(targetLabel);
                  actionsTaken.push(`Re-centered part "${targetLabel}" target Tm to ${midpoint}°C to reduce ΔTm.`);
                  repaired = true;
                }
              }
            }
          }
        }

        // Seamless junction overlap split rebalancing for ANY failing part (first, internal, last, or vector PCR):
        // resolves 5'-tail-to-5'-tail hetero-dimers, tail self-dimers, and tail hairpins regardless of part count.
        if (seamlessMethods.includes(state.method)) {
          const dimerHairpinCodes = new Set([
            'HETERODIMER_3P_CRITICAL',
            'SELFDIMER_CRITICAL',
            'SELFDIMER_MODERATE',
            'HAIRPIN_3P_CRITICAL',
          ]);
          const handledTargets = new Set();
          for (const d of primerDiags) {
            if (!dimerHairpinCodes.has(d.code)) continue;
            const targetLabel = d.data?.pair || d.data?.reaction || null;
            if (!targetLabel || handledTargets.has(targetLabel)) continue;
            handledTargets.add(targetLabel);

            const isVecTarget = targetLabel === vecPcrLabel;
            const partIdx = isVecTarget ? -1 : workingParts.findIndex(p => p.name === targetLabel);
            if (!isVecTarget && partIdx < 0) continue;

            const pairObj = isVecTarget
              ? attempt.vectorPrimers
              : (attempt.partPrimers || []).find(pp => pp.part === targetLabel);
            const priorExclusions = isVecTarget
              ? state.excludeVectorPrimerPairs.length
              : (state.excludePartPrimerPairs.get(targetLabel) || []).length;
            const tailDriven = isTailDrivenPrimerIssue(pairObj, d.code);
            const adjacentJunctions = isVecTarget ? [0, junctionCount - 1] : [partIdx, partIdx + 1];
            const splitChoice = findBestJunctionSplit(adjacentJunctions, touchedJunctions, repairLinVecRaw);
            if (splitChoice && splitChoice.improvement > 0 && (tailDriven || priorExclusions >= 1 || splitChoice.score < 5)) {
              applyJunctionSplit(splitChoice, `resolve ${d.code} on ${targetLabel}`);
              splitRepairedLabels.add(targetLabel);
              repaired = true;
            }
          }
        }

        const severeVectorTailDimer =
          !repaired &&
          seamlessMethods.includes(state.method) &&
          !state.hasExplicitInsertionPosition &&
          state.insertionShift < 90 &&
          primerDiags.some(
            d =>
              ['SELFDIMER_MODERATE', 'SELFDIMER_CRITICAL', 'HETERODIMER_3P_CRITICAL', 'HAIRPIN_3P_CRITICAL'].includes(d.code) &&
              (d.data?.pair === vecPcrLabel ||
                d.data?.pair === workingParts[0]?.name ||
                d.data?.pair === workingParts[workingParts.length - 1]?.name)
          );
        if (severeVectorTailDimer) {
          state.insertionShift += 30;
          state.excludeVectorPrimerPairs = [];
          state.excludePartPrimerPairs.clear();
          resetVectorJunctionSplits();
          actionsTaken.push(
            `Shifted seamless insertion junction by +30 bp (total shift ${state.insertionShift} bp) to avoid palindromic/dimer-prone overlap tail.`
          );
          repaired = true;
        }
        if (!severeVectorTailDimer) {
          for (const d of primerDiags) {
            const targetLabel = d.data?.pair || d.data?.reaction || null;
            if (!targetLabel || splitRepairedLabels.has(targetLabel)) continue;
            if (targetLabel === vecPcrLabel && attempt.vectorPrimers?.forward?.sequence && attempt.vectorPrimers?.reverse?.sequence) {
              const vKey = `${attempt.vectorPrimers.forward.sequence}|${attempt.vectorPrimers.reverse.sequence}`;
              if (d.code === 'SELF_PRIMING_AMPLICON' && !state.hasExplicitInsertionPosition) {
                state.insertionShift += 30;
                state.excludeVectorPrimerPairs = [];
                excludedAny = true;
              } else if (!state.excludeVectorPrimerPairs.includes(vKey)) {
                state.excludeVectorPrimerPairs.push(vKey);
                excludedAny = true;
              } else if (!state.hasExplicitInsertionPosition) {
                state.insertionShift += 24;
                state.excludeVectorPrimerPairs = [];
                excludedAny = true;
              }
            } else {
              const matched = (attempt.partPrimers || []).find(pp => pp.part === targetLabel);
              if (matched?.forward?.sequence && matched?.reverse?.sequence) {
                const pKey = `${matched.forward.sequence}|${matched.reverse.sequence}`;
                const list = state.excludePartPrimerPairs.get(targetLabel) || [];
                if (!list.includes(pKey)) {
                  list.push(pKey);
                  state.excludePartPrimerPairs.set(targetLabel, list);
                  excludedAny = true;
                }
              }
            }
          }
          if (excludedAny) {
            actionsTaken.push('Excluded failing primer candidate(s) and advanced to next ranked pair.');
            repaired = true;
          }
        }
      }

      // Cross-reaction Unified Annealing Temperature (Ta) convergence:
      // if all hard gates pass but multi-part PCR reactions span >4°C in recommended Ta,
      // converge outlier parts toward the median reaction Ta so all PCRs run on one block.
      if (!repaired && !state.taConvergedOnce && attempt.construct && attempt.verification.failCount === 0) {
        const rxnTas = [];
        if (attempt.vectorPrimers && Number.isFinite(attempt.vectorPrimers.recommendedTa)) {
          rxnTas.push({ part: null, ta: attempt.vectorPrimers.recommendedTa });
        }
        for (const pp of attempt.partPrimers || []) {
          if (Number.isFinite(pp?.recommendedTa)) rxnTas.push({ part: pp.part, ta: pp.recommendedTa });
        }
        if (rxnTas.length >= 2) {
          const sortedTas = rxnTas.map(r => r.ta).sort((a, b) => a - b);
          const spread = Number((sortedTas[sortedTas.length - 1] - sortedTas[0]).toFixed(2));
          if (spread > 4.0) {
            const medianTa = sortedTas[Math.floor(sortedTas.length / 2)];
            const anchorTm = Math.max(55, Math.min(68, Number((medianTa + 3).toFixed(1))));
            let adjusted = false;
            for (const r of rxnTas) {
              if (r.part && Math.abs(r.ta - medianTa) > 2.0) {
                state.partTargetTms.set(r.part, anchorTm);
                adjusted = true;
              }
            }
            if (adjusted) {
              state.taConvergedOnce = true;
              actionsTaken.push(
                `Converged multi-part PCR target Tm toward ${anchorTm}°C (reducing Ta spread from ${spread}°C).`
              );
              repaired = true;
            }
          }
        }
      }

      iterations.push({
        iteration: iter,
        method: state.method,
        status: attempt.verification.status,
        failCount: attempt.verification.failCount,
        warnCount: attempt.verification.warnCount,
        diagnostics: [...codes],
        actionsTaken,
      });

      if (!repaired) break;
    }

    const final = best || {
      construct: null,
      partPrimers: [],
      partPcrResults: [],
      vectorPrimers: null,
      vectorPcr: null,
      verification: lastFailure || { status: 'fail', passed: false, checks: [], diagnostics: [] },
      method: state.method,
    };

    // Design colony PCR & Sanger sequencing walk primers spanning the assembled multi-part insert
    let verificationPrimers = null;
    if (final.construct?.sequence) {
      try {
        const firstOrigin = this._findSequenceOrigin1(final.construct.sequence, workingParts[0].sequence, true);
        const lastPart = workingParts[workingParts.length - 1];
        const lastOrigin = this._findSequenceOrigin1(final.construct.sequence, lastPart.sequence, true);
        const insStart = Number.isFinite(firstOrigin) ? firstOrigin : 1;
        const insEnd = Number.isFinite(lastOrigin)
          ? Math.min(final.construct.sequence.length, lastOrigin + lastPart.sequence.length - 1)
          : Math.min(
              final.construct.sequence.length,
              insStart + workingParts.reduce((s, p) => s + p.sequence.length, 0) - 1
            );
        verificationPrimers = Planner.designVerificationPrimers(final.construct.sequence, {
          insertStart: insStart,
          insertEnd: insEnd,
          topology: final.construct.topology,
          emptyVectorSeq: vecSeq,
        });
      } catch {
        verificationPrimers = null;
      }
    }

    const finalPenaltyScore = Number.isFinite(final.verification?.penaltyScore) ? final.verification.penaltyScore : null;
    const improvementDelta =
      initialPenaltyScore !== null && finalPenaltyScore !== null
        ? Number((initialPenaltyScore - finalPenaltyScore).toFixed(2))
        : 0;
    const optimizationOutcome = this._classifyOptimizationOutcome({
      iterations,
      finalVerification: final.verification,
      initialPenaltyScore,
      finalPenaltyScore,
      strategyEscalated: state.strategyEscalated,
    });

    const allFinalTas = [
      ...(final.vectorPrimers && Number.isFinite(final.vectorPrimers.recommendedTa)
        ? [final.vectorPrimers.recommendedTa]
        : []),
      ...(final.partPrimers || []).map(pp => pp?.recommendedTa).filter(Number.isFinite),
    ];
    // Use the lowest per-reaction Ta (not mean) so every fragment PCR anneals cleanly on a single block
    // and matches ProtocolRecipeEvaluator.calculateRecommendedTa across all primer Tms.
    const unifiedTaC = allFinalTas.length
      ? Number(Math.min(...allFinalTas).toFixed(1))
      : null;
    const taSpreadC =
      allFinalTas.length >= 2
        ? Number((Math.max(...allFinalTas) - Math.min(...allFinalTas)).toFixed(2))
        : 0;

    return {
      success: Boolean(final.construct && final.verification.passed),
      status: final.verification.status,
      method: final.method,
      initialMethod,
      strategySelectionSource,
      pinnedProtocol: pinned
        ? {
            id: pinned.protocol.id,
            name: pinned.protocol.name,
            category: pinned.protocol.category,
            method: pinned.method,
            source: pinned.source,
          }
        : null,
      ggEnzyme: state.ggEnzyme,
      partCount: workingParts.length,
      partLengthsBp: workingParts.map(p => p.sequence.length),
      junctionOverlapLengths: state.junctionOverlapLengths.slice(),
      unifiedTaC,
      taSpreadC,
      ...(protocolCompatibilityWarnings.length ? { protocolCompatibilityWarnings } : {}),
      vectorPreparation: final.vectorPcr ? 'pcr' : state.vectorPreparation === 'pcr' ? 'pcr' : 'linearized',
      linearizationMode: final.vectorPcr
        ? 'inverse_pcr'
        : state.linearizationEnzyme && state.insertionShift === 0
          ? 'single_digest'
          : state.vectorPreparation === 'pcr'
            ? 'inverse_pcr'
            : 'prelinearized',
      linearizationEnzyme: final.vectorPcr ? null : state.linearizationEnzyme || null,
      vectorPrimers: final.vectorPrimers || null,
      vectorPcr: final.vectorPcr
        ? {
            length: final.vectorPcr.sequence.length,
            ampliconCount: final.vectorPcr.ampliconCount,
            offTargetAmplicons: final.vectorPcr.offTargetAmplicons,
            thermodynamics: final.vectorPcr.thermodynamics,
          }
        : null,
      repaired: iterations.length > 1 && Boolean(final.verification.passed),
      optimizationOutcome,
      initialPenaltyScore,
      finalPenaltyScore,
      improvementDelta,
      strategyEscalated: state.strategyEscalated,
      escalationReason: state.escalationReason,
      totalIterations: iterations.length,
      iterations,
      construct: final.construct,
      partPrimers: final.partPrimers,
      partPcrResults: final.partPcrResults || [],
      verificationPrimers,
      domestication: state.domesticationLog,
      verification: final.verification,
    };
  }

  /**
   * Closed-loop Site-Directed Mutagenesis supporting BOTH:
   *  - Q5 back-to-back whole-plasmid PCR (`back_to_back`)
   *  - QuikChange Lightning overlapping primers (`complementary_overlapping`)
   *
   * Auto-discovers CDS coordinates from plasmid features when `aaMutation` is supplied
   * without `cdsStart`/`cdsEnd`, optimizes synonymous replacement codons for silent
   * diagnostic restriction site screening, verifies whole-plasmid primer specificity
   * (Gate 2) + exact circular mutant sequence equivalence, and supports multi-site
   * mutations (`mutations[]`).
   */
  static runMutagenesis({
    template,
    mutationSpec = {},
    mutations = null,
    multiSiteStrategy = 'auto',
    geneName = null,
    host = 'ecoli',
    primerStyle = null,
    targetTm = null,
    maxIterations = 5,
    enableSilentScreeningSite = true,
    protocols = null,
    signal = null,
    onProgress = null,
    database = null,
  } = {}) {
    const { Cloning, Designer, Planner, Verifier } = this._getDeps();
    const db = database || Cloning.enzymeDatabase();
    const seq = Cloning.cleanSequence(template?.sequence || template, 'Template');
    const topology = template?.topology || 'circular';
    if (topology !== 'circular') {
      throw new Error('Closed-loop primer mutagenesis requires a circular plasmid template.');
    }
    const features = Array.isArray(template?.features) ? template.features.map(f => ({ ...f })) : [];

    // Support multi-site mutagenesis when `mutations[]` has >=2 items:
    //  - Proximal mutations within <=15 bp are merged into ONE composite primer pair (1 PCR)
    //  - Distant mutations (>15 bp) execute sequentially on canonicalized plasmid coordinates
    if (Array.isArray(mutations) && mutations.length >= 2) {
      // Pre-resolve every mutation's genomic coordinates on the starting plasmid to cluster proximal sites
      const preResolved = mutations.map((raw, origIdx) => {
        const spec = typeof raw === 'string' ? { aaMutation: raw } : { ...(raw || {}) };
        if (spec.aaMutation) {
          const resolved = Planner.resolveAminoAcidMutation(seq, {
            aaMutation: spec.aaMutation,
            cdsStart: spec.cdsStart ?? null,
            cdsEnd: spec.cdsEnd ?? null,
            strand: spec.strand ?? null,
            features,
            geneName: spec.geneName || geneName || null,
            host,
          });
          return { origIdx, spec, resolved, position: resolved.position, length: resolved.length, replacement: resolved.replacement };
        }
        const position = Number(spec.position);
        const length = Math.max(0, Math.floor(Number(spec.length) || 1));
        const replacement = spec.replacement ? Cloning.cleanSequence(spec.replacement, 'Replacement') : '';
        return { origIdx, spec, resolved: null, position, length, replacement };
      });
      preResolved.sort((a, b) => a.position - b.position);

      const clusters = [];
      for (const item of preResolved) {
        const prevCluster = clusters[clusters.length - 1];
        if (prevCluster) {
          const prevLast = prevCluster[prevCluster.length - 1];
          const prevEnd = prevLast.position + Math.max(1, prevLast.length) - 1;
          const gapBp = item.position - prevEnd;
          if (gapBp >= 1 && gapBp <= 15) {
            prevCluster.push(item);
            continue;
          }
        }
        clusters.push([item]);
      }

      // One-pot multi-fragment seamless assembly SDM for >=2 distant mutation clusters
      // (auto-selected when >=3 distant clusters exist, or explicitly requested via
      // multiSiteStrategy='seamless_assembly'). Splits circular plasmid at mutation
      // clusters into k PCR arcs whose mutated 5' overlaps assemble in one NEBuilder pot.
      const normMultiStrat = String(multiSiteStrategy || 'auto').toLowerCase();
      const kClusters = clusters.length;
      if (kClusters >= 2 && (normMultiStrat === 'seamless_assembly' || (normMultiStrat === 'auto' && kClusters >= 3))) {
        const clusterBlocks = clusters.map(cluster => {
          const first = cluster[0];
          const last = cluster[cluster.length - 1];
          const start1 = first.position;
          const end1 = last.position + Math.max(1, last.length) - 1;
          let rep = '';
          let cur = start1;
          for (const m of cluster) {
            if (m.position > cur) rep += seq.slice(cur - 1, m.position - 1);
            rep += m.replacement || '';
            cur = m.position + Math.max(0, m.length);
          }
          if (cur <= end1) rep += seq.slice(cur - 1, end1);
          return {
            start0: start1 - 1,
            end0: end1,
            length: end1 - start1 + 1,
            replacement: rep,
            labels: cluster.map(m => m.spec.aaMutation || `pos${m.position}`),
            cluster,
          };
        });
        // Check minimum circular spacing between consecutive clusters (>= 60 bp so each PCR arc is amplifiable)
        let minArcLen = Infinity;
        for (let ci = 0; ci < kClusters; ci++) {
          const a = clusterBlocks[ci];
          const b = clusterBlocks[(ci + 1) % kClusters];
          const arcLen = ci < kClusters - 1 ? b.start0 - a.end0 : (seq.length - a.end0) + b.start0;
          if (arcLen < minArcLen) minArcLen = arcLen;
        }
        if (minArcLen >= 60) {
          const onePot = this._runOnePotMultiSiteSdm({
            seq,
            features,
            templateName: template?.name || 'plasmid',
            clusterBlocks,
            targetTm: targetTm ?? 60.0,
            protocols,
            signal,
            Cloning,
            Designer,
            Planner,
            Verifier,
            db,
          });
          if (onePot?.success) {
            return {
              ...onePot,
              mergedProximalClusters: clusters.filter(c => c.length > 1).length,
            };
          }
          if (normMultiStrat === 'seamless_assembly') {
            return {
              ...onePot,
              mergedProximalClusters: clusters.filter(c => c.length > 1).length,
            };
          }
          // Under 'auto', transparently fall back to sequential SDM if one-pot could not converge
        }
      }

      let currentTemplate = { ...template, sequence: seq, topology: 'circular', features };
      const allSiteResults = [];
      const combinedIterations = [];
      let mergedProximalClusters = 0;
      let cumulativeDelta = 0;

      for (let ci = 0; ci < clusters.length; ci++) {
        signal?.throwIfAborted?.();
        const cluster = clusters[ci];
        let clusterSpec;
        if (cluster.length === 1) {
          clusterSpec = cluster[0].spec;
        } else {
          mergedProximalClusters += 1;
          const first = cluster[0];
          const last = cluster[cluster.length - 1];
          const spanStart1 = first.position + cumulativeDelta;
          const spanEnd1 = last.position + Math.max(1, last.length) - 1 + cumulativeDelta;
          const curSeq = currentTemplate.sequence;
          let combinedReplacement = '';
          let cursor1 = spanStart1;
          for (const m of cluster) {
            const mStart1 = m.position + cumulativeDelta;
            const mEnd1 = mStart1 + Math.max(0, m.length);
            if (mStart1 > cursor1) {
              combinedReplacement += curSeq.slice(cursor1 - 1, mStart1 - 1);
            }
            combinedReplacement += m.replacement || '';
            cursor1 = mEnd1;
          }
          if (cursor1 <= spanEnd1) {
            combinedReplacement += curSeq.slice(cursor1 - 1, spanEnd1);
          }
          clusterSpec = {
            position: spanStart1,
            length: spanEnd1 - spanStart1 + 1,
            replacement: combinedReplacement,
            compositeLabels: cluster.map(m => m.spec.aaMutation || `pos${m.position}`),
          };
        }

        const siteRes = this.runMutagenesis({
          template: currentTemplate,
          mutationSpec: clusterSpec,
          geneName: cluster[0].spec.geneName || geneName,
          host,
          primerStyle,
          targetTm,
          maxIterations,
          enableSilentScreeningSite,
          protocols,
          signal,
          onProgress,
          database: db,
        });
        if (cluster.length > 1 && siteRes.mutation) {
          siteRes.mutation = {
            ...siteRes.mutation,
            aaMutation: clusterSpec.compositeLabels.join('+'),
            compositeMutations: cluster.map(m => m.resolved || m.spec),
            mergedProximal: true,
          };
        }
        allSiteResults.push(siteRes);
        for (const it of siteRes.iterations || []) {
          combinedIterations.push({
            ...it,
            siteIndex: ci + 1,
            aaMutation: siteRes.mutation?.aaMutation || null,
          });
        }
        if (!siteRes.success || !siteRes.construct?.sequence) {
          return {
            ...siteRes,
            mutations: allSiteResults.map(r => r.mutation),
            mergedProximalClusters,
            siteResults: allSiteResults,
            iterations: combinedIterations,
            totalIterations: combinedIterations.length,
          };
        }
        cumulativeDelta += siteRes.construct.sequence.length - currentTemplate.sequence.length;
        currentTemplate = {
          ...currentTemplate,
          sequence: siteRes.construct.sequence,
          features: siteRes.construct.features || features,
        };
      }
      const last = allSiteResults[allSiteResults.length - 1];
      return {
        ...last,
        mutations: allSiteResults.map(r => r.mutation),
        mergedProximalClusters,
        reactionCount: clusters.length,
        siteResults: allSiteResults,
        iterations: combinedIterations,
        totalIterations: combinedIterations.length,
      };
    }

    const hasNumMut = v => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
    const protoConstraints =
      typeof Planner?.deriveProtocolDesignConstraints === 'function'
        ? Planner.deriveProtocolDesignConstraints(protocols)
        : {
            tmConditions: null,
            primer: { targetTmC: 60.0, minAnnealingLength: 18, maxAnnealingLength: 28, maxTmDiffC: null, clampBases: null },
            mutagenesis: { primerStyle: null, targetTmC: null, minAnnealingLength: null, maxAnnealingLength: null, maxTmDiffC: null, maxConstructBp: null },
          };
    const mutDC = protoConstraints.mutagenesis;
    const effPrimerStyle = String(primerStyle || mutDC.primerStyle || 'back_to_back').toLowerCase();
    const effTargetTm = hasNumMut(targetTm)
      ? Number(targetTm)
      : mutDC.targetTmC ?? (effPrimerStyle.includes('overlapping') ? 78.0 : 62.0);
    const effMinAnneal = mutDC.minAnnealingLength;
    const effMaxAnneal = mutDC.maxAnnealingLength;
    const tmConditions = protoConstraints.tmConditions;
    const maxTmDiffC = mutDC.maxTmDiffC ?? protoConstraints.primer.maxTmDiffC;

    let mutationCandidates;
    if (mutationSpec.aaMutation) {
      mutationCandidates = Planner.resolveAminoAcidMutationCandidates(seq, {
        aaMutation: mutationSpec.aaMutation,
        cdsStart: mutationSpec.cdsStart ?? null,
        cdsEnd: mutationSpec.cdsEnd ?? null,
        strand: mutationSpec.strand ?? null,
        features,
        geneName: mutationSpec.geneName || geneName || null,
        host,
        database: db,
      });
      if (!enableSilentScreeningSite) {
        mutationCandidates.sort((a, b) => a.hammingDistance - b.hammingDistance || a.codonPreferenceRank - b.codonPreferenceRank);
      }
    } else {
      const position = Number(mutationSpec.position);
      const length = Number(mutationSpec.length) || 1;
      const replacement = mutationSpec.replacement ? Cloning.cleanSequence(mutationSpec.replacement, 'Replacement') : '';
      mutationCandidates = [{ position, length, replacement, screeningSite: null }];
    }

    // Build ranked candidate pool combining synonymous mutation codons × SDM primer pairs
    const candidatePool = [];
    const codonsToTry = mutationCandidates.slice(0, 3);
    for (const mut of codonsToTry) {
      const designed = Designer.designMutagenesisPrimers(seq, {
        position: mut.position,
        length: mut.length,
        replacement: mut.replacement,
        primerStyle: effPrimerStyle,
        targetTm: effTargetTm,
        minAnnealingLength: effMinAnneal,
        maxAnnealingLength: effMaxAnneal,
        conditions: tmConditions,
        topN: 6,
      });
      for (const pair of designed.candidates || []) {
        const screeningBonus = enableSilentScreeningSite && mut.screeningSite ? -3.0 : 0;
        candidatePool.push({
          mutation: mut,
          pair,
          rankScore: (pair.designScore || 0) + screeningBonus,
        });
      }
    }
    candidatePool.sort((a, b) => a.rankScore - b.rankScore);

    const iterations = [];
    let best = null;
    let initialPenaltyScore = null;
    const excludeKeys = new Set();
    const cap = Math.max(1, Math.min(8, Number(maxIterations) || 5));

    for (let iter = 1; iter <= cap; iter++) {
      signal?.throwIfAborted?.();
      try {
        onProgress?.({ stage: 'design_and_optimize', iteration: iter, maxIterations: cap, method: 'mutagenesis' });
      } catch {
        /* ignore */
      }
      const nextCand = candidatePool.find(c => !excludeKeys.has(`${c.pair.forward.sequence}|${c.pair.reverse.sequence}`));
      if (!nextCand) break;
      const { pair, mutation: curMut } = nextCand;
      excludeKeys.add(`${pair.forward.sequence}|${pair.reverse.sequence}`);

      const pos0 = curMut.position - 1;
      const delLen = curMut.length;
      const rep = curMut.replacement || '';
      const expectedMutantSeq = seq.slice(0, pos0) + rep + seq.slice(pos0 + delLen);

      let construct;
      try {
        construct = Cloning.mutagenesisPrimers(
          { mode: 'primers', forward: pair.forward.sequence, reverse: pair.reverse.sequence, circularize: true },
          { sequence: seq, topology: 'circular', features, ...(tmConditions ? { bindingStringency: tmConditions } : {}) }
        );
      } catch (simErr) {
        iterations.push({
          iteration: iter,
          method: 'mutagenesis',
          status: 'fail',
          failCount: 1,
          warnCount: 0,
          exactMutantMatch: false,
          diagnostics: ['SIMULATION_ERROR'],
          actionsTaken: [`SDM primer pair failed simulation (${simErr.message}); advancing to next candidate.`],
        });
        continue;
      }

      const doubled = construct.sequence + construct.sequence;
      const exactMutantMatch =
        construct.sequence.length === expectedMutantSeq.length && doubled.includes(expectedMutantSeq);

      // Preserve the parent circular plasmid's origin and annotations when exact
      // mutant equivalence is verified (preventing origin-rotation from clipping
      // the mutated CDS feature during downstream reporting or sequential SDM).
      if (exactMutantMatch) {
        const deltaLen = rep.length - delLen;
        const preservedFeatures = features.map(f => {
          const s = Number(f.start);
          const e = Number(f.end);
          if (!Number.isFinite(s) || !Number.isFinite(e)) return { ...f };
          const mutPos1 = curMut.position;
          const mutEnd1 = mutPos1 + delLen - 1;
          const newStart = s > mutEnd1 ? s + deltaLen : s;
          const newEnd = e >= mutPos1 ? e + deltaLen : e;
          return { ...f, start: Math.max(1, newStart), end: Math.max(1, newEnd) };
        });
        construct = {
          ...construct,
          sequence: expectedMutantSeq,
          features: preservedFeatures,
        };
      }
      if (exactMutantMatch) {
        // Canonicalize circular origin back to parent plasmid bp 1 so annotated CDS/ori
        // features stay unsplit and sequential multi-site mutagenesis preserves coordinates.
        const lengthDelta = rep.length - delLen;
        const mutEnd1 = curMut.position + delLen - 1;
        const alignedFeatures = features.map(f => {
          const s = Number(f?.start);
          const e = Number(f?.end);
          if (!Number.isFinite(s) || !Number.isFinite(e)) return { ...f };
          const newStart = s > mutEnd1 ? s + lengthDelta : s;
          const newEnd = e >= curMut.position ? Math.max(newStart, e + lengthDelta) : e;
          return { ...f, start: Math.max(1, newStart), end: Math.min(expectedMutantSeq.length, newEnd) };
        });
        construct = {
          ...construct,
          sequence: expectedMutantSeq,
          features: alignedFeatures,
        };
      }

      const verification = Verifier.verify({
        construct,
        method: 'mutagenesis',
        vector: { sequence: seq, topology: 'circular' },
        primers: pair,
        expectedTopology: 'circular',
        tmConditions,
        maxTmDiffC,
        database: db,
      });

      if (!exactMutantMatch) {
        verification.passed = false;
        verification.status = 'fail';
        verification.failCount += 1;
        verification.diagnostics.unshift({
          code: 'MUTATION_NOT_APPLIED',
          gate: 'G1_structure_and_frame',
          severity: 'fail',
          message: 'Simulated mutagenesis product does not match expected circular mutant sequence.',
          repairHint: 'Adjust mutagenic primer boundaries and re-simulate.',
        });
      }

      if (initialPenaltyScore === null && Number.isFinite(verification.penaltyScore)) {
        initialPenaltyScore = verification.penaltyScore;
      }

      const outcome = { construct, primers: pair, mutation: curMut, verification, exactMutantMatch };
      if (this._isBetterOutcome(outcome, best)) best = outcome;

      const codes = verification.diagnostics.map(d => d.code);
      iterations.push({
        iteration: iter,
        method: 'mutagenesis',
        primerStyle: pair.style,
        status: verification.status,
        failCount: verification.failCount,
        warnCount: verification.warnCount,
        exactMutantMatch,
        diagnostics: codes,
        actionsTaken:
          verification.status === 'pass'
            ? [
                curMut.screeningSite
                  ? `Converged (${pair.style}, silent screening site: ${curMut.screeningSite.change} ${curMut.screeningSite.enzyme}).`
                  : `Converged (${pair.style}).`,
              ]
            : ['Trying next thermodynamic SDM primer/codon candidate.'],
      });
      if (verification.status === 'pass') break;
    }

    const final = best || {
      construct: null,
      primers: null,
      mutation: mutationCandidates[0] || null,
      verification: { status: 'fail', passed: false, checks: [], diagnostics: [] },
      exactMutantMatch: false,
    };
    const finalPenaltyScore = Number.isFinite(final.verification?.penaltyScore) ? final.verification.penaltyScore : null;
    const improvementDelta =
      initialPenaltyScore !== null && finalPenaltyScore !== null
        ? Number((initialPenaltyScore - finalPenaltyScore).toFixed(2))
        : 0;
    const optimizationOutcome = this._classifyOptimizationOutcome({
      iterations,
      finalVerification: final.verification,
      initialPenaltyScore,
      finalPenaltyScore,
      strategyEscalated: false,
    });

    return {
      success: Boolean(final.construct && final.verification.passed && final.exactMutantMatch),
      status: final.verification.status,
      method: 'mutagenesis',
      primerStyle: final.primers?.style || effPrimerStyle,
      mutation: final.mutation,
      screeningSite: final.mutation?.screeningSite || null,
      exactMutantMatch: final.exactMutantMatch,
      repaired: iterations.length > 1 && Boolean(final.verification.passed),
      optimizationOutcome,
      initialPenaltyScore,
      finalPenaltyScore,
      improvementDelta,
      totalIterations: iterations.length,
      iterations,
      construct: final.construct,
      primers: final.primers,
      verification: final.verification,
    };
  }

  /**
   * One-pot multi-fragment seamless assembly mutagenesis: splits a circular
   * plasmid at `k >= 2` distant mutation clusters into `k` parallel PCR arcs
   * whose mutated 5' tails create >=24 bp exact overlaps spanning every mutation,
   * independently simulates all `k` PCRs + NEBuilder HiFi circular assembly,
   * verifies exact circular sequence equivalence, and runs 6-gate verification.
   */
  static _runOnePotMultiSiteSdm({
    seq,
    features = [],
    templateName = 'plasmid',
    clusterBlocks = [],
    targetTm = 60.0,
    protocols = null,
    signal = null,
    Cloning,
    Designer,
    Planner,
    Verifier,
    db,
  }) {
    const n = seq.length;
    const k = clusterBlocks.length;
    const sliceCircular = (start0, end0) => {
      const len = end0 - start0;
      if (len <= 0) return '';
      let out = '';
      let p = ((start0 % n) + n) % n;
      let rem = len;
      while (rem > 0) {
        const take = Math.min(rem, n - p);
        out += seq.slice(p, p + take);
        rem -= take;
        p = 0;
      }
      return out;
    };

    // Build exact expected circular mutant sequence in parent bp-1 frame
    let expectedMutantSeq = '';
    let prevEnd0 = 0;
    for (const cb of clusterBlocks) {
      expectedMutantSeq += seq.slice(prevEnd0, cb.start0) + cb.replacement;
      prevEnd0 = cb.end0;
    }
    expectedMutantSeq += seq.slice(prevEnd0);

    const protoConstraints =
      typeof Planner?.deriveProtocolDesignConstraints === 'function'
        ? Planner.deriveProtocolDesignConstraints(protocols)
        : { tmConditions: null, primer: { targetTmC: 60.0, minAnnealingLength: 18, maxAnnealingLength: 28, maxTmDiffC: null } };
    const tmConditions = protoConstraints.tmConditions;
    const maxTmDiffC = protoConstraints.primer.maxTmDiffC;
    const effTargetTm =
      targetTm !== null && targetTm !== undefined && targetTm !== '' && Number.isFinite(Number(targetTm))
        ? Number(targetTm)
        : protoConstraints.primer.targetTmC;

    const flankLen = 12;
    const partPrimers = [];
    const partPcrResults = [];
    const simulatedParts = [];

    try {
      for (let i = 0; i < k; i++) {
        signal?.throwIfAborted?.();
        const cur = clusterBlocks[i];
        const next = clusterBlocks[(i + 1) % k];
        const arcSeq =
          i < k - 1 ? seq.slice(cur.end0, next.start0) : seq.slice(cur.end0) + seq.slice(0, next.start0);
        const leftFlank = sliceCircular(cur.start0 - flankLen, cur.start0);
        const rightFlankNext = sliceCircular(next.end0, next.end0 + flankLen);
        const fwdTail = leftFlank + cur.replacement;
        const revTail = Cloning.reverseComplement(next.replacement + rightFlankNext);

        const designed = Designer.designCloningPrimers(arcSeq, {
          method: 'nebuilder',
          forwardTail: fwdTail,
          reverseTail: revTail,
          targetTm: effTargetTm,
          minPrimerLength: Math.max(18, protoConstraints.primer.minAnnealingLength || 18),
          maxPrimerLength: Math.max(26, protoConstraints.primer.maxAnnealingLength || 28),
          ...(maxTmDiffC ? { maxTmDiffC } : {}),
          ...(tmConditions ? { conditions: tmConditions } : {}),
        });
        if (!designed.best) {
          throw new Error(`Could not design one-pot mutagenic primers for fragment ${i + 1}/${k}.`);
        }

        const pcr = Cloning.pcr(
          {
            forward: designed.best.forward.sequence,
            reverse: designed.best.reverse.sequence,
            forwardTail: designed.best.forward.fivePrimeTail,
            reverseTail: designed.best.reverse.fivePrimeTail,
          },
          {
            sequence: seq,
            topology: 'circular',
            chromosome: templateName,
            features,
            ...(tmConditions ? { bindingStringency: tmConditions } : {}),
          }
        );
        const fragLabel = `mut_frag_${i + 1}_${cur.labels.join('_')}`;
        partPrimers.push({ part: fragLabel, ...designed.best });
        partPcrResults.push({ label: fragLabel, pcrResult: pcr });
        simulatedParts.push({
          name: fragLabel,
          sequence: pcr.sequence,
          topology: 'linear',
          features: pcr.features || [],
        });
      }

      let construct = Cloning.overlapAssembly(simulatedParts, {
        minOverlap: 18,
        topology: 'circular',
        method: 'nebuilder',
      });
      const doubled = construct.sequence + construct.sequence;
      const exactMutantMatch =
        construct.sequence.length === expectedMutantSeq.length && doubled.includes(expectedMutantSeq);

      if (exactMutantMatch) {
        // Canonicalize circular origin back to parent bp 1 and adjust feature spans
        const alignedFeatures = features.map(f => {
          const s = Number(f?.start);
          const e = Number(f?.end);
          if (!Number.isFinite(s) || !Number.isFinite(e)) return { ...f };
          let shiftS = 0;
          let shiftE = 0;
          for (const cb of clusterBlocks) {
            const delta = cb.replacement.length - cb.length;
            const cbStart1 = cb.start0 + 1;
            const cbEnd1 = cb.end0;
            if (s > cbEnd1) shiftS += delta;
            if (e >= cbStart1) shiftE += delta;
          }
          const ns = Math.max(1, s + shiftS);
          const ne = Math.min(expectedMutantSeq.length, Math.max(ns, e + shiftE));
          return { ...f, start: ns, end: ne };
        });
        construct = { ...construct, sequence: expectedMutantSeq, features: alignedFeatures };
      }

      const verification = Verifier.verify({
        construct,
        method: 'nebuilder',
        vector: { sequence: seq, topology: 'circular' },
        expectedTopology: 'circular',
        pcrResults: partPcrResults,
        primerPairs: partPrimers.map(pp => ({ label: pp.part, forward: pp.forward, reverse: pp.reverse })),
        tmConditions,
        maxTmDiffC,
        database: db,
      });

      if (!exactMutantMatch) {
        verification.passed = false;
        verification.status = 'fail';
        verification.failCount += 1;
        verification.diagnostics.unshift({
          code: 'MUTATION_NOT_APPLIED',
          gate: 'G1_structure_and_frame',
          severity: 'fail',
          message: 'One-pot seamless assembly product does not match expected multi-site mutant sequence.',
          repairHint: 'Fall back to sequential site-directed mutagenesis.',
        });
      }

      const allLabels = clusterBlocks.flatMap(cb => cb.labels);
      const summaryMutation = {
        aaMutation: allLabels.join('+'),
        position: clusterBlocks[0].start0 + 1,
        length: clusterBlocks[0].length,
        replacement: clusterBlocks[0].replacement,
        onePotClusters: clusterBlocks.map(cb => ({ position: cb.start0 + 1, labels: cb.labels })),
      };
      const iterations = [
        {
          iteration: 1,
          method: 'mutagenesis',
          status: verification.status,
          failCount: verification.failCount,
          warnCount: verification.warnCount,
          exactMutantMatch,
          diagnostics: verification.diagnostics.map(d => d.code),
          actionsTaken: [
            `One-pot ${k}-fragment NEBuilder seamless mutagenesis introducing ${allLabels.join(', ')} in a single assembly reaction.`,
          ],
        },
      ];
      return {
        success: Boolean(construct && verification.passed && exactMutantMatch),
        status: verification.status,
        method: 'mutagenesis',
        multiSiteStrategy: 'seamless_assembly',
        onePotFragmentCount: k,
        reactionCount: k,
        primerStyle: 'seamless_overlap_mutagenesis',
        mutation: summaryMutation,
        mutations: clusterBlocks.map(cb => ({
          aaMutation: cb.labels.join('+'),
          position: cb.start0 + 1,
          length: cb.length,
          replacement: cb.replacement,
        })),
        screeningSite: null,
        exactMutantMatch,
        repaired: false,
        optimizationOutcome: verification.passed ? (verification.warnCount === 0 ? 'first_pass_clean' : 'best_effort_with_warnings') : 'failed',
        initialPenaltyScore: verification.penaltyScore ?? null,
        finalPenaltyScore: verification.penaltyScore ?? null,
        improvementDelta: 0,
        totalIterations: 1,
        iterations,
        construct,
        primers: partPrimers[0] || null,
        partPrimers,
        partPcrResults,
        verification,
      };
    } catch (err) {
      return {
        success: false,
        status: 'fail',
        method: 'mutagenesis',
        multiSiteStrategy: 'seamless_assembly',
        onePotFragmentCount: k,
        reactionCount: k,
        exactMutantMatch: false,
        construct: null,
        primers: null,
        partPrimers,
        verification: {
          status: 'fail',
          passed: false,
          failCount: 1,
          warnCount: 0,
          checks: [],
          diagnostics: [{ code: 'SIMULATION_ERROR', gate: 'G1_structure_and_frame', severity: 'fail', message: err.message }],
        },
        iterations: [{ iteration: 1, method: 'mutagenesis', status: 'fail', diagnostics: ['SIMULATION_ERROR'], actionsTaken: [err.message] }],
        totalIterations: 1,
      };
    }
  }

  /**
   * Closed-loop annealed oligo duplex cloning (CRISPR sgRNA, shRNA, short tags/linkers)
   * into a Type IIS (e.g., BbsI, BsmBI, BsaI) or dual-enzyme linearized vector.
   *
   * Supports direct `spacerSequence` OR automatic SpCas9 PAM (`NGG`) spacer discovery
   * from `targetSequence`, enforces CRISPR biological QC (`TTTT` Pol III terminator,
   * GC bounds, homopolymer, internal Type IIS conflict), and simulates duplex ligation.
   */
  static runOligoAnnealing({
    vector,
    spacerSequence = null,
    targetSequence = null,
    insertName = 'oligo_insert',
    enzymes = ['BbsI'],
    prependGForU6 = false,
    database = null,
  } = {}) {
    const { Cloning, Designer, Verifier } = this._getDeps();
    const db = database || Cloning.enzymeDatabase();

    const vecSeq = Cloning.cleanSequence(vector?.sequence || vector, 'Vector');
    const vecTopology = vector?.topology || 'circular';
    const vecFeatures = Array.isArray(vector?.features) ? vector.features.map(f => ({ ...f })) : [];
    const vecName = vector?.name || 'vector';
    const enzymeList = Array.isArray(enzymes) ? enzymes.filter(Boolean) : [enzymes || 'BbsI'];
    const actionsTaken = [];

    // Automatic SpCas9 NGG PAM spacer discovery when targetSequence is supplied instead of spacerSequence
    let discoveredSpacers = null;
    let rawSpacer = spacerSequence;
    if (!rawSpacer && targetSequence) {
      const targetClean = Cloning.cleanSequence(targetSequence, 'Target sequence');
      const winStart = Math.floor(targetClean.length * 0.05);
      const winEnd = Math.max(winStart + 25, Math.floor(targetClean.length * 0.65));
      const candidates = [];
      const scanStrand = (seqStr, strand) => {
        for (let i = Math.max(20, winStart); i <= Math.min(seqStr.length - 3, winEnd); i++) {
          if (seqStr.slice(i + 1, i + 3) !== 'GG') continue;
          const sp = seqStr.slice(i - 20, i);
          if (/[^ACGT]/.test(sp)) continue;
          const gc = ((sp.match(/[GC]/g) || []).length / 20) * 100;
          const hasPolyT = /TTTT/.test(sp);
          const hasHomopolymer = /([ACGT])\1{4,}/.test(sp);
          const internalCuts = Cloning.findCuts(sp, enzymeList, db, { topology: 'linear' }).length;
          let score = 100 - Math.abs(gc - 55) * 0.8;
          if (hasPolyT) score -= 45;
          if (hasHomopolymer) score -= 15;
          if (internalCuts > 0) score -= 50;
          if (sp.endsWith('G')) score += 4;
          if (sp.startsWith('G')) score += 3;
          candidates.push({
            spacer: sp,
            pam: seqStr.slice(i, i + 3),
            strand,
            gcContent: Number(gc.toFixed(1)),
            hasPolyT,
            internalCuts,
            score: Number(score.toFixed(2)),
          });
        }
      };
      scanStrand(targetClean, '+');
      scanStrand(Cloning.reverseComplement(targetClean), '-');
      candidates.sort((a, b) => b.score - a.score);
      if (!candidates.length) {
        throw new Error('No candidate SpCas9 NGG sgRNA spacer found in targetSequence.');
      }
      discoveredSpacers = candidates.slice(0, 5);
      rawSpacer = candidates[0].spacer;
      actionsTaken.push(
        `Auto-selected top SpCas9 sgRNA spacer (${rawSpacer}, PAM ${candidates[0].pam}, GC ${candidates[0].gcContent}%, score ${candidates[0].score}).`
      );
    }

    let core = Cloning.cleanSequence(rawSpacer, 'Spacer / oligo insert');
    if (core.length < 12 || core.length > 120) {
      throw new Error(`Oligo annealing insert must be 12–120 bp (got ${core.length} bp).`);
    }

    let prependedG = false;
    if (prependGForU6 && !core.startsWith('G')) {
      core = `G${core}`;
      prependedG = true;
      actionsTaken.push('Prepended 5′-G to spacer for efficient U6/H1 Pol III transcription initiation.');
    }

    const digest = Cloning.digest(vecSeq, enzymeList, {
      topology: vecTopology,
      database: db,
      features: vecFeatures,
    });
    if (digest.fragments.length < 1) {
      throw new Error(`Vector digestion with ${enzymeList.join(' + ')} yielded no fragments.`);
    }

    // Select the vector backbone (marker-bearing or largest fragment)
    const backbone =
      digest.fragments.length === 1
        ? digest.fragments[0]
        : Cloning._selectBackboneFragment(digest.fragments, 'marker');
    const vecRight = backbone.rightEnd; // meets duplex leftEnd
    const vecLeft = backbone.leftEnd; // meets duplex rightEnd

    // Build top & bottom oligos with exact complementary sticky ends
    let topOligo = core;
    let bottomOligo = Cloning.reverseComplement(core);
    let leftOverhangTop = '';
    let rightOverhangBottom = '';

    // Left junction (vecRight <-> duplex.leftEnd)
    if (vecRight.len > 0) {
      if (vecRight.strand === 'bottom') {
        leftOverhangTop = Cloning.reverseComplement(vecRight.seq);
        topOligo = leftOverhangTop + topOligo;
      } else if (vecRight.strand === 'top') {
        bottomOligo = bottomOligo + Cloning.reverseComplement(vecRight.seq);
      }
    }

    // Right junction (duplex.rightEnd <-> vecLeft)
    if (vecLeft.len > 0) {
      if (vecLeft.strand === 'top') {
        rightOverhangBottom = Cloning.reverseComplement(vecLeft.seq);
        bottomOligo = rightOverhangBottom + bottomOligo;
      } else if (vecLeft.strand === 'bottom') {
        topOligo = topOligo + Cloning.reverseComplement(vecLeft.seq);
      }
    }

    // Independent Step 1: Simulate oligo annealing
    const duplex = Cloning.annealOligos({ oligo1: topOligo, oligo2: bottomOligo }, {});
    const leftCompatible = Cloning.endsPair(vecRight, duplex.leftEnd).compatible;
    const rightCompatible = Cloning.endsPair(duplex.rightEnd, vecLeft).compatible;
    if (!leftCompatible || !rightCompatible) {
      throw new Error(
        `Designed oligo duplex overhangs (L:${duplex.leftEnd.seq || 'blunt'}, R:${duplex.rightEnd.seq || 'blunt'}) ` +
          `are incompatible with digested vector ends.`
      );
    }

    // Independent Step 2: Simulate circular ligation
    const insertStart1 = backbone.top.length + leftOverhangTop.length + 1;
    const constructSeq = backbone.top + topOligo;
    const insertEnd1 = insertStart1 + core.length - 1;

    const features = [
      ...(backbone.features || []),
      {
        type: 'misc_feature',
        name: insertName,
        start: insertStart1,
        end: insertEnd1,
        strand: 1,
        qualifiers: {
          note: `Annealed oligo insert (${enzymeList.join('+')}${prependedG ? ', +5′-G' : ''})`,
        },
      },
    ];

    const residualCuts = Cloning.findCuts(constructSeq, enzymeList, db, { topology: 'circular' });
    const nonDirectional = vecLeft.len === vecRight.len && vecLeft.seq === vecRight.seq && vecLeft.strand !== vecRight.strand;
    const warnings = [];
    const oligoBiologyDiags = [];

    if (nonDirectional) {
      warnings.push('Vector ends are symmetric; oligo duplex can insert in either orientation unless asymmetric overhangs are used.');
    }
    const hasTypeIIs = enzymeList.some(e => db.get(e)?.isotype === 'typeIIs' || db.get(e)?.cutsOutsideSite);
    if (residualCuts.length > 0 && hasTypeIIs) {
      warnings.push(
        `Construct retains ${residualCuts.length} ${enzymeList.join('/')} site(s) — verify spacer does not introduce an internal Type IIS site.`
      );
    }

    // G0 CRISPR / Oligo biological QC
    const coreGc = Number((((core.match(/[GC]/g) || []).length / core.length) * 100).toFixed(1));
    const hasU6Context =
      prependGForU6 ||
      vecFeatures.some(f => /\b(u6|h1)\b/i.test(`${f.name || ''} ${f.qualifiers?.note || ''}`));
    if (/TTTT/.test(core)) {
      const msg = 'Spacer contains a poly-T (TTTT) tract that causes premature RNA Pol III (U6/H1) termination.';
      warnings.push(msg);
      oligoBiologyDiags.push({
        code: 'POL3_TERMINATOR_RISK',
        gate: 'G0_crispr_oligo_qc',
        severity: 'warn',
        message: msg,
        repairHint: 'Select an alternative sgRNA spacer free of TTTT motifs.',
        data: { hasU6Context },
      });
    }
    if (coreGc < 30 || coreGc > 75) {
      const msg = `Spacer GC content (${coreGc}%) is outside the recommended 30%–75% window for efficient annealing/targeting.`;
      warnings.push(msg);
      oligoBiologyDiags.push({
        code: 'OLIGO_GC_EXTREME',
        gate: 'G0_crispr_oligo_qc',
        severity: 'warn',
        message: msg,
        repairHint: 'Choose a spacer with 40%–70% GC content.',
        data: { gcContent: coreGc },
      });
    }
    if (/([ACGT])\1{4,}/.test(core)) {
      const msg = 'Spacer contains a >=5-nt homopolymer run that increases synthesis slip and off-target risk.';
      warnings.push(msg);
      oligoBiologyDiags.push({
        code: 'OLIGO_HOMOPOLYMER_RISK',
        gate: 'G0_crispr_oligo_qc',
        severity: 'warn',
        message: msg,
        repairHint: 'Avoid >=5-nt homopolymer tracts in sgRNA spacers.',
      });
    }

    const construct = {
      name: `${vecName}_${insertName}_oligo`,
      sequence: constructSeq,
      topology: 'circular',
      features,
      insertInterval: { start: insertStart1, end: insertEnd1, length: core.length },
      nonDirectional,
      vectorSelfLigationRisk: nonDirectional,
      residualSiteCount: residualCuts.length,
      summary: [
        `Circular construct ${constructSeq.length.toLocaleString()} bp (${vecName} + ${insertName} annealed duplex)`,
        `Top oligo (${topOligo.length} nt): 5′-${topOligo}-3′ | Bottom oligo (${bottomOligo.length} nt): 5′-${bottomOligo}-3′`,
        `Duplex core Tm: ${duplex.tm ?? '?'}°C · Overhangs L:${duplex.leftEnd.seq || 'blunt'} / R:${duplex.rightEnd.seq || 'blunt'}`,
      ],
      detail: [
        `Vector digested with ${enzymeList.join(' + ')} → backbone ${backbone.top.length} bp`,
        `Annealed duplex verified compatible at both left and right ends`,
      ],
      warnings,
    };

    const topTm = Number(Designer.calculateTm(core).toFixed(2));
    const oligoPair = {
      forward: {
        role: 'top_oligo',
        sequence: topOligo,
        fivePrimeTail: leftOverhangTop,
        annealingSequence: core,
        length: topOligo.length,
        tm: topTm,
        gcContent: Number((((topOligo.match(/[GC]/g) || []).length / topOligo.length) * 100).toFixed(1)),
      },
      reverse: {
        role: 'bottom_oligo',
        sequence: bottomOligo,
        fivePrimeTail: rightOverhangBottom,
        annealingSequence: Cloning.reverseComplement(core),
        length: bottomOligo.length,
        tm: topTm,
        gcContent: Number((((bottomOligo.match(/[GC]/g) || []).length / bottomOligo.length) * 100).toFixed(1)),
      },
      tmDifference: 0,
      duplexTm: duplex.tm,
    };

    const verification = Verifier.verify({
      construct,
      method: 'oligo_annealing',
      vector: { sequence: vecSeq, topology: vecTopology },
      insert: { sequence: core },
      expectedTopology: 'circular',
      enzymes: enzymeList,
      database: db,
    });

    if (oligoBiologyDiags.length > 0) {
      verification.diagnostics.push(...oligoBiologyDiags);
      verification.warnCount += oligoBiologyDiags.length;
      verification.penaltyScore += oligoBiologyDiags.length * 10;
      if (verification.status === 'pass') verification.status = 'warn';
      verification.checks.push({
        gate: 'G0_crispr_oligo_qc',
        name: 'CRISPR / Oligo Biological QC',
        status: 'warn',
        summary: oligoBiologyDiags.map(d => d.code).join(', '),
        metrics: { gcContent: coreGc, hasPolyT: /TTTT/.test(core) },
      });
    }

    actionsTaken.push(
      `Designed ${topOligo.length}-nt / ${bottomOligo.length}-nt complementary oligos matching ${enzymeList.join('+')} sticky ends and verified duplex ligation.`
    );

    return {
      success: Boolean(verification.passed),
      status: verification.status,
      method: 'oligo_annealing',
      enzymes: enzymeList,
      prependedG,
      repaired: false,
      optimizationOutcome: verification.passed
        ? verification.warnCount > 0
          ? 'best_effort_with_warnings'
          : 'first_pass_clean'
        : 'failed',
      initialPenaltyScore: verification.penaltyScore,
      finalPenaltyScore: verification.penaltyScore,
      improvementDelta: 0,
      ...(discoveredSpacers ? { discoveredSpacers } : {}),
      totalIterations: 1,
      iterations: [
        {
          iteration: 1,
          method: 'oligo_annealing',
          status: verification.status,
          failCount: verification.failCount,
          warnCount: verification.warnCount,
          diagnostics: verification.diagnostics.map(d => d.code),
          actionsTaken,
        },
      ],
      construct,
      primers: oligoPair,
      duplex,
      verification,
    };
  }
}

if (typeof window !== 'undefined') window.ClosedLoopRefiner = ClosedLoopRefiner;
if (typeof module !== 'undefined' && module.exports) module.exports = ClosedLoopRefiner;

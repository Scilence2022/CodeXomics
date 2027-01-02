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
    database = null,
  } = {}) {
    const { Cloning, Designer, Planner, Verifier } = this._getDeps();
    const db = database || Cloning.enzymeDatabase();

    // Derive protocol-guided design defaults when caller did not explicitly override
    const assemblyDC = protocols?.assembly?.designConstraints || {};
    const pcrDC = protocols?.pcr?.designConstraints || {};
    const hasNum = v => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
    const effOverlapLength = hasNum(overlapLength)
      ? Number(overlapLength)
      : Number(assemblyDC.overlapLength?.recommended) || 24;
    const effTargetTm = hasNum(targetTm)
      ? Number(targetTm)
      : Number(pcrDC.primer?.targetTmC || assemblyDC.primer?.targetTmC) || 60.0;
    const effMinPrimerLen = hasNum(minPrimerLength)
      ? Number(minPrimerLength)
      : Number(pcrDC.primer?.minAnnealingLength || assemblyDC.primer?.minAnnealingLength) || 18;
    const effMaxPrimerLen = hasNum(maxPrimerLength)
      ? Number(maxPrimerLength)
      : Number(pcrDC.primer?.maxAnnealingLength || assemblyDC.primer?.maxAnnealingLength) || 28;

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
    const fallbackGgEnzymes = [ggEnzyme, pinned?.ggEnzyme, ggStrategy?.enzyme, 'BsaI', 'BsmBI', 'BbsI', 'SapI', 'PaqCI']
      .filter(Boolean)
      .filter((v, i, arr) => arr.indexOf(v) === i);

    // Working mutable refinement state
    const state = {
      method: workingMethod,
      enzymePairIdx: 0,
      enzymes: candidateEnzymePairs[0] || ['EcoRI', 'XhoI'],
      ggEnzymeIdx: 0,
      ggEnzyme: fallbackGgEnzymes[0] || 'BsaI',
      ggOverhangs:
        Array.isArray(ggOverhangs) && ggOverhangs.length === 2
          ? ggOverhangs.slice()
          : Cloning.HIGH_FIDELITY_4BP_OVERHANGS.slice(0, 2),
      insertionPosition:
        Number.isFinite(Number(insertionPosition))
          ? Number(insertionPosition)
          : plan.strategies.find(s => seamlessMethods.includes(s.method))?.insertionPosition ||
            Math.floor(vecSeq.length / 2),
      overlapLength: Math.max(15, Math.min(45, effOverlapLength)),
      overlapShift: 0,
      framePad5p: '',
      framePad3p: '',
      stripStopCodon: Boolean(stripStopCodon),
      isCtermFusion: Boolean(fusionTrailingSeq) || goal === 'fusion_c_term',
      fusionLeadingLength: fusionLeadingSeq ? String(fusionLeadingSeq).length : 0,
      hasExplicitFusionOrProtein: Boolean(expectedProtein || fusionLeadingSeq || fusionTrailingSeq),
      workingInsertSeq: rawInsSeq,
      domesticationLog: [],
      excludePrimerPairs: [],
      excludeVectorPrimerPairs: [],
      vectorPreparation: useVectorPcr ? 'pcr' : normalizedVecPrep,
      minPrimerLength: Math.max(15, effMinPrimerLen),
      maxPrimerLength: Math.max(22, effMaxPrimerLen),
      targetTm: effTargetTm,
      strategyEscalated: initialEscalated,
      escalationReason: initialEscalationReason,
    };

    const visitedStates = new Set();
    const iterations = [];
    let bestOutcome = null;
    let lastFailure = null;

    const stateSignature = () =>
      JSON.stringify([
        state.method,
        state.enzymes,
        state.ggEnzyme,
        state.ggOverhangs,
        state.insertionPosition,
        state.overlapLength,
        state.overlapShift,
        state.framePad5p,
        state.framePad3p,
        state.stripStopCodon,
        state.workingInsertSeq.length,
        state.domesticationLog.length,
        state.excludePrimerPairs.length,
        state.excludeVectorPrimerPairs.length,
        state.minPrimerLength,
      ]);

    const isBetter = (cand, incumbent) => {
      if (!incumbent) return true;
      if (cand.verification.failCount !== incumbent.verification.failCount) {
        return cand.verification.failCount < incumbent.verification.failCount;
      }
      if (cand.verification.warnCount !== incumbent.verification.warnCount) {
        return cand.verification.warnCount < incumbent.verification.warnCount;
      }
      return cand.verification.penaltyScore < incumbent.verification.penaltyScore;
    };

    const cap = Math.max(1, Math.min(12, Number(maxIterations) || 6));

    for (let iter = 1; iter <= cap; iter++) {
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
          fusionLeadingSeq,
          fusionTrailingSeq,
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
      totalIterations: iterations.length,
      iterations,
      construct: final.construct,
      primers: final.primers,
      vectorPreparation: final.vectorPcr ? 'pcr' : state.vectorPreparation === 'pcr' ? 'pcr' : 'linearized',
      vectorPrimers: final.vectorPrimers || null,
      vectorPcr: final.vectorPcr
        ? {
            length: final.vectorPcr.sequence.length,
            ampliconCount: final.vectorPcr.ampliconCount,
            offTargetAmplicons: final.vectorPcr.offTargetAmplicons,
            thermodynamics: final.vectorPcr.thermodynamics,
          }
        : null,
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
    excludePairKeys = [],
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
      excludePairKeys,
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

      const primerDesign = Designer.designCloningPrimers(insSeq, {
        method: 'restriction',
        leftRecognition: leftEnz.recognition,
        rightRecognition: rightEnz.recognition,
        framePad5p,
        framePad3p,
        targetTm: state.targetTm,
        minPrimerLength: state.minPrimerLength,
        maxPrimerLength: state.maxPrimerLength,
        excludePairKeys: state.excludePrimerPairs,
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
      const [ohLeft, ohRight] = state.ggOverhangs;

      const primerDesign = Designer.designCloningPrimers(insSeq, {
        method: 'golden_gate',
        typeIIsRecognition: enzyme.recognition,
        leftOverhang: ohLeft,
        rightOverhang: ohRight,
        framePad5p,
        framePad3p,
        targetTm: state.targetTm,
        minPrimerLength: state.minPrimerLength,
        maxPrimerLength: state.maxPrimerLength,
        excludePairKeys: state.excludePrimerPairs,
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
        }
      );

      // Prepare acceptor vector: if vectorPreparation === 'pcr', amplify with outward Type IIS adapters;
      // else if vector already has 2 Type IIS sites use it directly;
      // otherwise linearize at insertionPosition with outward Type IIS adapters.
      const existingVecCuts = Cloning.findCuts(vecSeq, [enzyme.name], db, { topology: vecTopology });
      let acceptorPart;
      if (state.vectorPreparation === 'pcr') {
        const pos0 = ((state.insertionPosition - 1 + state.overlapShift) % vecSeq.length + vecSeq.length) % vecSeq.length;
        const leftAdapter = `GCAT${enzyme.recognition}A${ohRight}`;
        const rightAdapter = `${ohLeft}T${Cloning.reverseComplement(enzyme.recognition)}ATGC`;
        const vecPrep = this._prepareVectorByPcr({
          vecSeq,
          vecTopology,
          vecFeatures,
          vecName,
          pos0,
          forwardTail: leftAdapter,
          reverseTail: Cloning.reverseComplement(rightAdapter),
          targetTm: state.targetTm,
          minPrimerLength: state.minPrimerLength,
          maxPrimerLength: state.maxPrimerLength,
          excludePairKeys: state.excludeVectorPrimerPairs,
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
        const leftAdapter = `GCAT${enzyme.recognition}A${ohRight}`;
        const rightAdapter = `${ohLeft}T${Cloning.reverseComplement(enzyme.recognition)}ATGC`;
        acceptorPart = {
          name: `${vecName}_gg_acceptor`,
          sequence: leftAdapter + linearized + rightAdapter,
          topology: 'linear',
          features: mappedVecFeatures.map(f => ({
            ...f,
            start: f.start + leftAdapter.length,
            end: f.end + leftAdapter.length,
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
        excludePairKeys: state.excludePrimerPairs,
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
      let linearizedVec;
      let mappedVecFeatures;
      if (state.vectorPreparation === 'pcr') {
        const vecPrep = this._prepareVectorByPcr({
          vecSeq,
          vecTopology,
          vecFeatures,
          vecName,
          pos0,
          targetTm: state.targetTm,
          minPrimerLength: state.minPrimerLength,
          maxPrimerLength: state.maxPrimerLength,
          excludePairKeys: state.excludeVectorPrimerPairs,
          Cloning,
          Designer,
        });
        vectorPrimers = vecPrep.vectorPrimers;
        vectorPcr = vecPrep.vectorPcr;
        linearizedVec = vecPrep.linearizedVec;
        mappedVecFeatures = vecPrep.mappedFeatures;
      } else {
        linearizedVec = vecSeq.slice(pos0) + vecSeq.slice(0, pos0);
        mappedVecFeatures = Cloning._mapFeaturesToFragment(
          vecFeatures,
          vecSeq.length,
          pos0,
          vecSeq.length,
          true,
          0
        ).mapped;
      }

      const armLen = state.overlapLength;
      // Right end of linearizedVec meets 5' end of insert; left end of linearizedVec meets 3' end of insert
      const vectorLeftFlank = linearizedVec.slice(linearizedVec.length - armLen);
      const vectorRightFlank = linearizedVec.slice(0, armLen);

      const primerDesign = Designer.designCloningPrimers(insSeq, {
        method,
        vectorLeftFlank,
        vectorRightFlank,
        framePad5p,
        framePad3p,
        targetTm: state.targetTm,
        minPrimerLength: state.minPrimerLength,
        maxPrimerLength: state.maxPrimerLength,
        excludePairKeys: state.excludePrimerPairs,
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
      database: db,
    });

    return {
      construct,
      primers: designedPair,
      pcrResult,
      vectorPrimers,
      vectorPcr,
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

    const resolveDomesticationOptions = () => {
      const codingFeatures = this._extractCodingFeatures(insFeatures, state.workingInsertSeq.length);
      if (codingFeatures.length > 0) {
        return { host, database: db, cdsFeatures: codingFeatures };
      }
      if (
        insSourceType === 'region' ||
        (!state.hasExplicitFusionOrProtein && !this._looksLikeSingleCds(state.workingInsertSeq))
      ) {
        // Never mutate non-coding regions as frame-0 codons
        return { host, database: db, cdsFeatures: [] };
      }
      return { host, database: db };
    };

    // 1. Frameshift repair (exact deterministic nucleotide padding)
    if (codes.has('FRAMESHIFT_AT_JUNCTION')) {
      const diag = diagnostics.find(d => d.code === 'FRAMESHIFT_AT_JUNCTION');
      const padBp = diag?.data?.suggestedPadBp || 1;
      const pad = padBp === 1 ? 'G' : padBp === 2 ? 'GG' : '';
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
        state.excludePrimerPairs = [];
        actionsTaken.push(`Switched Golden Gate Type IIS enzyme to ${state.ggEnzyme}.`);
        changed = true;
      }
    }

    if (codes.has('PALINDROMIC_OVERHANG') || codes.has('DUPLICATE_OVERHANG') || codes.has('LOW_GG_FIDELITY')) {
      const nextPair = [Cloning.HIGH_FIDELITY_4BP_OVERHANGS[0], Cloning.HIGH_FIDELITY_4BP_OVERHANGS[5]];
      if (state.ggOverhangs.join(',') !== nextPair.join(',')) {
        state.ggOverhangs = nextPair;
        state.excludePrimerPairs = [];
        actionsTaken.push(`Replaced Golden Gate overhangs with orthogonal high-fidelity pair ${nextPair.join(' / ')}.`);
        changed = true;
      }
    }

    // 5. Overlap Tm or hairpin issues -> adjust homology arm length or slide junction
    if (codes.has('OVERLAP_TM_LOW')) {
      if (state.overlapLength < 40) {
        state.overlapLength = Math.min(40, state.overlapLength + 6);
        state.excludePrimerPairs = [];
        actionsTaken.push(`Extended homology overlap arm to ${state.overlapLength} bp to raise junction Tm.`);
        changed = true;
      }
    } else if (codes.has('OVERLAP_TM_HIGH')) {
      if (state.overlapLength > 18) {
        state.overlapLength = Math.max(18, state.overlapLength - 4);
        state.excludePrimerPairs = [];
        actionsTaken.push(`Shortened homology overlap arm to ${state.overlapLength} bp to reduce junction Tm.`);
        changed = true;
      }
    }
    if (codes.has('OVERLAP_HAIRPIN_CRITICAL')) {
      state.overlapShift += 6;
      state.overlapLength = Math.min(40, state.overlapLength + 2);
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
      codes.has('TM_MISMATCH_HIGH')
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
      if (codes.has('OFF_TARGET_AMPLICON') && state.minPrimerLength < 30) {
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
   * Closed-loop multi-part assembly (2..8 parts into a vector) using Golden Gate
   * or NEBuilder/Gibson seamless assembly. Designs PCR primers for every part,
   * independently simulates PCR for every part + multi-part assembly, runs 6-gate
   * verification, and automatically domesticates internal Type IIS sites or tunes
   * overlap arms until all gates pass.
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
    database = null,
  } = {}) {
    if (!Array.isArray(parts) || parts.length < 2) {
      throw new Error('runMultiPart requires at least 2 parts in addition to the vector.');
    }
    const { Cloning, Designer, Planner, Verifier } = this._getDeps();
    const db = database || Cloning.enzymeDatabase();

    const pinned = Planner.deriveProtocolStrategyConstraint(protocols);
    const seamlessMethods = Planner.SEAMLESS_METHODS || ['nebuilder', 'gibson', 'in_fusion'];
    const assemblyDC = protocols?.assembly?.designConstraints || {};
    const pcrDC = protocols?.pcr?.designConstraints || {};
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

    const effGgEnzyme = ggEnzyme || pinned?.ggEnzyme || 'BsaI';
    const effOverlapLength = hasNum(overlapLength)
      ? Number(overlapLength)
      : Number(assemblyDC.overlapLength?.multiPartRecommended || assemblyDC.overlapLength?.recommended) || 24;
    const effTargetTm = hasNum(targetTm)
      ? Number(targetTm)
      : Number(pcrDC.primer?.targetTmC || assemblyDC.primer?.targetTmC) || 60.0;
    const effMinPrimerLen = hasNum(minPrimerLength)
      ? Number(minPrimerLength)
      : Number(pcrDC.primer?.minAnnealingLength || assemblyDC.primer?.minAnnealingLength) || 18;
    const effMaxPrimerLen = hasNum(maxPrimerLength)
      ? Number(maxPrimerLength)
      : Number(pcrDC.primer?.maxAnnealingLength || assemblyDC.primer?.maxAnnealingLength) || 28;
    const fallbackSeamless =
      (Array.isArray(protocols?.assembly?.compatibility?.cloningMethods)
        ? protocols.assembly.compatibility.cloningMethods
            .map(m => String(m).toLowerCase())
            .find(m => seamlessMethods.includes(m))
        : null) || 'nebuilder';

    const state = {
      method: initialMethod,
      ggEnzyme: effGgEnzyme,
      insertionPosition: Number.isFinite(Number(insertionPosition))
        ? Number(insertionPosition)
        : Math.floor(vecSeq.length / 2),
      insertionShift: 0,
      overlapLength: Math.max(15, Math.min(40, effOverlapLength)),
      minPrimerLength: Math.max(15, effMinPrimerLen),
      maxPrimerLength: Math.max(22, effMaxPrimerLen),
      vectorPreparation: useVectorPcr ? 'pcr' : normalizedVecPrep,
      excludeVectorPrimerPairs: [],
      excludePartPrimerPairs: new Map(),
      domesticationLog: [],
      strategyEscalated: false,
      escalationReason: null,
    };
    targetTm = effTargetTm;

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
    const iterations = [];
    let best = null;
    let lastFailure = null;
    const cap = Math.max(1, Math.min(10, Number(maxIterations) || 6));

    for (let iter = 1; iter <= cap; iter++) {
      const actionsTaken = [];
      let attempt;

      try {
        const pos0 = ((state.insertionPosition - 1 + state.insertionShift) % vecSeq.length + vecSeq.length) % vecSeq.length;
        const partPrimers = [];
        const partPcrResults = [];
        let vectorPrimers = null;
        let vectorPcr = null;
        const simulatedParts = [];

        if (state.method === 'golden_gate') {
          const enzyme = Cloning.resolveEnzyme(state.ggEnzyme, db);
          const junctionCount = workingParts.length + 1;
          const overhangs = Cloning.HIGH_FIDELITY_4BP_OVERHANGS.slice(0, junctionCount);
          const vecLeftAdapter = `GCAT${enzyme.recognition}A${overhangs[junctionCount - 1]}`;
          const vecRightAdapter = `${overhangs[0]}T${Cloning.reverseComplement(enzyme.recognition)}ATGC`;

          if (state.vectorPreparation === 'pcr') {
            const vecPrep = this._prepareVectorByPcr({
              vecSeq,
              vecTopology,
              vecFeatures,
              vecName,
              pos0,
              forwardTail: vecLeftAdapter,
              reverseTail: Cloning.reverseComplement(vecRightAdapter),
              targetTm,
              minPrimerLength: state.minPrimerLength,
              maxPrimerLength: state.maxPrimerLength,
              excludePairKeys: state.excludeVectorPrimerPairs,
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
              sequence: vecLeftAdapter + linVec + vecRightAdapter,
              topology: 'linear',
              features: Cloning._mapFeaturesToFragment(
                vecFeatures,
                vecSeq.length,
                pos0,
                vecSeq.length,
                true,
                vecLeftAdapter.length
              ).mapped,
            });
          }

          for (let i = 0; i < workingParts.length; i++) {
            const p = workingParts[i];
            const excludePairKeys = state.excludePartPrimerPairs.get(p.name) || [];
            const designed = Designer.designCloningPrimers(p.sequence, {
              method: 'golden_gate',
              typeIIsRecognition: enzyme.recognition,
              leftOverhang: overhangs[i],
              rightOverhang: overhangs[i + 1],
              targetTm,
              minPrimerLength: state.minPrimerLength,
              maxPrimerLength: state.maxPrimerLength,
              excludePairKeys,
            });
            if (!designed.best) throw new Error(`Could not design Golden Gate primers for part "${p.name}".`);
            const pcr = Cloning.pcr(
              {
                forward: designed.best.forward.sequence,
                reverse: designed.best.reverse.sequence,
                forwardTail: designed.best.forward.fivePrimeTail,
                reverseTail: designed.best.reverse.fivePrimeTail,
              },
              { sequence: p.sequence, topology: 'linear', chromosome: p.name, features: p.features }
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
            database: db,
          });
          attempt = { construct, partPrimers, partPcrResults, vectorPrimers, vectorPcr, verification };
        } else {
          let linVec;
          let vecMappedFeatures;
          if (state.vectorPreparation === 'pcr') {
            const vecPrep = this._prepareVectorByPcr({
              vecSeq,
              vecTopology,
              vecFeatures,
              vecName,
              pos0,
              targetTm,
              minPrimerLength: state.minPrimerLength,
              maxPrimerLength: state.maxPrimerLength,
              excludePairKeys: state.excludeVectorPrimerPairs,
              Cloning,
              Designer,
            });
            vectorPrimers = vecPrep.vectorPrimers;
            vectorPcr = vecPrep.vectorPcr;
            linVec = vecPrep.linearizedVec;
            vecMappedFeatures = vecPrep.mappedFeatures;
          } else {
            linVec = vecSeq.slice(pos0) + vecSeq.slice(0, pos0);
            vecMappedFeatures = Cloning._mapFeaturesToFragment(vecFeatures, vecSeq.length, pos0, vecSeq.length, true, 0).mapped;
          }
          const arm = state.overlapLength;
          const half = Math.ceil(arm / 2);
          simulatedParts.push({
            name: vecName,
            sequence: linVec,
            topology: 'linear',
            features: vecMappedFeatures,
          });

          for (let i = 0; i < workingParts.length; i++) {
            const p = workingParts[i];
            const excludePairKeys = state.excludePartPrimerPairs.get(p.name) || [];
            const leftFlank =
              i === 0 ? linVec.slice(linVec.length - arm) : workingParts[i - 1].sequence.slice(-half);
            const rightFlank =
              i === workingParts.length - 1 ? linVec.slice(0, arm) : workingParts[i + 1].sequence.slice(0, half);
            const designed = Designer.designCloningPrimers(p.sequence, {
              method: state.method,
              vectorLeftFlank: leftFlank,
              vectorRightFlank: rightFlank,
              targetTm,
              minPrimerLength: state.minPrimerLength,
              maxPrimerLength: state.maxPrimerLength,
              excludePairKeys,
            });
            if (!designed.best) throw new Error(`Could not design ${state.method} primers for part "${p.name}".`);
            const pcr = Cloning.pcr(
              {
                forward: designed.best.forward.sequence,
                reverse: designed.best.reverse.sequence,
                forwardTail: designed.best.forward.fivePrimeTail,
                reverseTail: designed.best.reverse.fivePrimeTail,
              },
              { sequence: p.sequence, topology: 'linear', chromosome: p.name, features: p.features }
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

          const construct = Cloning.overlapAssembly(simulatedParts, {
            minOverlap: Math.min(18, arm),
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
        const code = dirtyParts.length > 0 ? 'INTERNAL_TYPE_IIS_SITE' : 'SIMULATION_ERROR';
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
            diagnostics: [{ code, severity: 'fail', message: err.message, data: { dirtyParts: dirtyParts.map(p => p.name) } }],
          },
        };
      }

      if (!attempt.construct) lastFailure = attempt.verification;
      if (attempt.construct && (!best || attempt.verification.penaltyScore < best.verification.penaltyScore)) {
        best = { ...attempt, method: state.method };
      }

      const codes = new Set(attempt.verification.diagnostics.map(d => d.code));
      if (attempt.verification.passed && attempt.verification.warnCount === 0) {
        iterations.push({ iteration: iter, method: state.method, status: 'pass', diagnostics: [], actionsTaken: ['Converged.'] });
        break;
      }

      let repaired = false;
      if ((codes.has('INTERNAL_TYPE_IIS_SITE') || codes.has('RESIDUAL_TYPE_IIS_SITE')) && state.method === 'golden_gate') {
        if (allowDomestication) {
          for (const p of workingParts) {
            if (Cloning.findCuts(p.sequence, [state.ggEnzyme], db, { topology: 'linear' }).length > 0) {
              const dom = Planner.domesticateSequence(p.sequence, [state.ggEnzyme], { host, database: db });
              if (dom.success && dom.mutationCount > 0) {
                p.sequence = dom.domesticatedSequence;
                state.domesticationLog.push(...dom.mutations.map(m => ({ part: p.name, ...m })));
                actionsTaken.push(`Domesticated part "${p.name}" (${dom.mutationCount} silent mutation(s) for ${state.ggEnzyme}).`);
                repaired = true;
              }
            }
          }
        }
        if (!repaired && allowStrategyFallback) {
          state.method = fallbackSeamless;
          state.strategyEscalated = true;
          state.escalationReason = `Escalated multi-part assembly from Golden Gate to ${fallbackSeamless}.`;
          actionsTaken.push(state.escalationReason);
          repaired = true;
        }
      }

      if (codes.has('OVERLAP_TM_LOW') && state.overlapLength < 40) {
        state.overlapLength = Math.min(40, state.overlapLength + 6);
        actionsTaken.push(`Extended multi-part overlap arms to ${state.overlapLength} bp.`);
        repaired = true;
      } else if (codes.has('OVERLAP_TM_HIGH') && state.overlapLength > 18) {
        state.overlapLength = Math.max(18, state.overlapLength - 4);
        actionsTaken.push(`Shortened multi-part overlap arms to ${state.overlapLength} bp.`);
        repaired = true;
      }
      if (codes.has('OVERLAP_HAIRPIN_CRITICAL')) {
        state.insertionShift += 6;
        state.overlapLength = Math.min(40, state.overlapLength + 2);
        state.excludeVectorPrimerPairs = [];
        actionsTaken.push(`Shifted vector insertion junction by +6 bp to break overlap hairpin.`);
        repaired = true;
      }

      const primerFailureCodes = new Set([
        'OFF_TARGET_AMPLICON',
        'SELF_PRIMING_AMPLICON',
        'HAIRPIN_3P_CRITICAL',
        'HETERODIMER_3P_CRITICAL',
        'SELFDIMER_CRITICAL',
        'TM_MISMATCH_HIGH',
      ]);
      const primerDiags = attempt.verification.diagnostics.filter(d => primerFailureCodes.has(d.code));
      if (primerDiags.length > 0) {
        let excludedAny = false;
        for (const d of primerDiags) {
          const targetLabel = d.data?.pair || d.data?.reaction || null;
          if (targetLabel === vecPcrLabel && attempt.vectorPrimers?.forward?.sequence && attempt.vectorPrimers?.reverse?.sequence) {
            const vKey = `${attempt.vectorPrimers.forward.sequence}|${attempt.vectorPrimers.reverse.sequence}`;
            if (!state.excludeVectorPrimerPairs.includes(vKey)) {
              state.excludeVectorPrimerPairs.push(vKey);
              excludedAny = true;
            } else {
              state.insertionShift += 6;
              state.excludeVectorPrimerPairs = [];
              excludedAny = true;
            }
          } else if (targetLabel) {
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

      iterations.push({
        iteration: iter,
        method: state.method,
        status: attempt.verification.status,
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
      vectorPreparation: final.vectorPcr ? 'pcr' : state.vectorPreparation === 'pcr' ? 'pcr' : 'linearized',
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
      strategyEscalated: state.strategyEscalated,
      escalationReason: state.escalationReason,
      totalIterations: iterations.length,
      iterations,
      construct: final.construct,
      partPrimers: final.partPrimers,
      partPcrResults: final.partPcrResults || [],
      domestication: state.domesticationLog,
      verification: final.verification,
    };
  }

  /**
   * Closed-loop Site-Directed Mutagenesis (Q5 back-to-back whole-plasmid PCR):
   * resolves nucleotide or amino-acid mutation (e.g. "K42A"), designs mutagenic primers,
   * independently simulates circular mutagenesis via CloningOperations.mutagenesisPrimers,
   * verifies exact circular mutant sequence equivalence + primer QC, and refines automatically.
   */
  static runMutagenesis({
    template,
    mutationSpec = {},
    host = 'ecoli',
    targetTm = 62.0,
    maxIterations = 5,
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

    let resolvedMut;
    if (mutationSpec.aaMutation) {
      resolvedMut = Planner.resolveAminoAcidMutation(seq, {
        aaMutation: mutationSpec.aaMutation,
        cdsStart: mutationSpec.cdsStart || 1,
        cdsEnd: mutationSpec.cdsEnd || seq.length,
        strand: mutationSpec.strand || 1,
        host,
      });
    } else {
      const position = Number(mutationSpec.position);
      const length = Number(mutationSpec.length) || 1;
      const replacement = mutationSpec.replacement ? Cloning.cleanSequence(mutationSpec.replacement, 'Replacement') : '';
      resolvedMut = { position, length, replacement };
    }

    const pos0 = resolvedMut.position - 1;
    const delLen = resolvedMut.length;
    const rep = resolvedMut.replacement || '';
    const expectedMutantSeq = seq.slice(0, pos0) + rep + seq.slice(pos0 + delLen);

    const buildSdmPair = (fwdAnnealLen, revAnnealLen) => {
      const rightAnneal = Cloning._sliceSequence(seq, pos0 + delLen, pos0 + delLen + fwdAnnealLen, true);
      const leftAnnealTop = Cloning._sliceSequence(seq, pos0 - revAnnealLen, pos0, true);
      const fwdSeq = rep + rightAnneal;
      const revSeq = Cloning.reverseComplement(leftAnnealTop);
      const fwdTm = Number(Designer.calculateTm(rightAnneal).toFixed(2));
      const revTm = Number(Designer.calculateTm(revSeq).toFixed(2));
      const hetero = Designer.calculateDimer(fwdSeq, revSeq);
      return {
        forward: {
          sequence: fwdSeq,
          annealingSequence: rightAnneal,
          fivePrimeTail: rep,
          length: fwdSeq.length,
          tm: fwdTm,
          gcContent: Number((((rightAnneal.match(/[GC]/g) || []).length / rightAnneal.length) * 100).toFixed(1)),
        },
        reverse: {
          sequence: revSeq,
          annealingSequence: revSeq,
          fivePrimeTail: '',
          length: revSeq.length,
          tm: revTm,
          gcContent: Number((((revSeq.match(/[GC]/g) || []).length / revSeq.length) * 100).toFixed(1)),
        },
        tmDifference: Number(Math.abs(fwdTm - revTm).toFixed(2)),
        recommendedTa: Number((Math.min(fwdTm, revTm) - 2).toFixed(1)),
        heteroDimer: hetero,
      };
    };

    const candidates = [];
    for (let fl = 18; fl <= 28; fl++) {
      for (let rl = 18; rl <= 28; rl++) {
        const pair = buildSdmPair(fl, rl);
        const pen =
          Math.abs(pair.forward.tm - targetTm) +
          Math.abs(pair.reverse.tm - targetTm) +
          pair.tmDifference * 1.5 +
          (pair.heteroDimer?.flagged ? (pair.heteroDimer.involves3Prime ? 15 : 5) : 0);
        candidates.push({ pair, pen });
      }
    }
    candidates.sort((a, b) => a.pen - b.pen);

    const iterations = [];
    let best = null;
    const excludeKeys = new Set();
    const cap = Math.max(1, Math.min(8, Number(maxIterations) || 5));

    for (let iter = 1; iter <= cap; iter++) {
      const nextCand = candidates.find(c => !excludeKeys.has(`${c.pair.forward.sequence}|${c.pair.reverse.sequence}`));
      if (!nextCand) break;
      const pair = nextCand.pair;
      excludeKeys.add(`${pair.forward.sequence}|${pair.reverse.sequence}`);

      const construct = Cloning.mutagenesisPrimers(
        { mode: 'primers', forward: pair.forward.sequence, reverse: pair.reverse.sequence, circularize: true },
        { sequence: seq, topology: 'circular', features }
      );

      const doubled = construct.sequence + construct.sequence;
      const exactMutantMatch =
        construct.sequence.length === expectedMutantSeq.length && doubled.includes(expectedMutantSeq);

      const verification = Verifier.verify({
        construct,
        method: 'mutagenesis',
        vector: { sequence: seq, topology: 'circular' },
        primers: pair,
        expectedTopology: 'circular',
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

      const outcome = { construct, primers: pair, verification, exactMutantMatch };
      if (!best || outcome.verification.penaltyScore < best.verification.penaltyScore) best = outcome;

      const codes = verification.diagnostics.map(d => d.code);
      iterations.push({
        iteration: iter,
        method: 'mutagenesis',
        status: verification.status,
        exactMutantMatch,
        diagnostics: codes,
        actionsTaken: verification.status === 'pass' ? ['Converged.'] : ['Trying next thermodynamic SDM primer pair.'],
      });
      if (verification.status === 'pass') break;
    }

    const final = best || {
      construct: null,
      primers: null,
      verification: { status: 'fail', passed: false, checks: [], diagnostics: [] },
      exactMutantMatch: false,
    };
    return {
      success: Boolean(final.construct && final.verification.passed && final.exactMutantMatch),
      status: final.verification.status,
      method: 'mutagenesis',
      mutation: resolvedMut,
      exactMutantMatch: final.exactMutantMatch,
      repaired: iterations.length > 1 && Boolean(final.verification.passed),
      totalIterations: iterations.length,
      iterations,
      construct: final.construct,
      primers: final.primers,
      verification: final.verification,
    };
  }

  /**
   * Closed-loop annealed oligo duplex cloning (CRISPR sgRNA, shRNA, short tags/linkers)
   * into a Type IIS (e.g., BbsI, BsmBI, BsaI) or dual-enzyme linearized vector.
   *
   * 1. Digests the circular vector to determine exact left/right sticky overhangs.
   * 2. Optionally prepends a 5'-G for U6/H1 Pol III transcription if missing (prependGForU6).
   * 3. Designs top & bottom oligos carrying exact complementary sticky-end overhangs.
   * 4. Independently simulates oligo annealing (`CloningOperations.annealOligos`) and
   *    verifies end compatibility (`CloningOperations.compatibleEnds`) + circular ligation.
   * 5. Runs 6-gate verification (including residual Type IIS site removal & hairpin checks).
   */
  static runOligoAnnealing({
    vector,
    spacerSequence,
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

    let core = Cloning.cleanSequence(spacerSequence, 'Spacer / oligo insert');
    if (core.length < 12 || core.length > 120) {
      throw new Error(`Oligo annealing insert must be 12–120 bp (got ${core.length} bp).`);
    }

    const enzymeList = Array.isArray(enzymes) ? enzymes.filter(Boolean) : [enzymes || 'BbsI'];
    const actionsTaken = [];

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
        // Vector has 5' bottom overhang -> duplex needs 5' top overhang = RC(vecRight.seq)
        leftOverhangTop = Cloning.reverseComplement(vecRight.seq);
        topOligo = leftOverhangTop + topOligo;
      } else if (vecRight.strand === 'top') {
        // Vector has 3' top overhang -> duplex needs 3' bottom overhang = RC(vecRight.seq)
        bottomOligo = bottomOligo + Cloning.reverseComplement(vecRight.seq);
      }
    }

    // Right junction (duplex.rightEnd <-> vecLeft)
    if (vecLeft.len > 0) {
      if (vecLeft.strand === 'top') {
        // Vector has 5' top overhang -> duplex needs 5' bottom overhang = RC(vecLeft.seq)
        rightOverhangBottom = Cloning.reverseComplement(vecLeft.seq);
        bottomOligo = rightOverhangBottom + bottomOligo;
      } else if (vecLeft.strand === 'bottom') {
        // Vector has 3' bottom overhang -> duplex needs 3' top overhang = RC(vecLeft.seq)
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

    // Independent Step 2: Simulate circular ligation (backbone.top already includes vecLeft 5' top bases & excludes vecRight 5' bottom bases)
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
    if (nonDirectional) {
      warnings.push('Vector ends are symmetric; oligo duplex can insert in either orientation unless asymmetric overhangs are used.');
    }
    if (residualCuts.length > 0 && enzymeList.some(e => db[e]?.typeIIs)) {
      warnings.push(
        `Construct retains ${residualCuts.length} ${enzymeList.join('/')} site(s) — verify spacer does not introduce an internal Type IIS site.`
      );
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

    actionsTaken.push(
      `Designed ${topOligo.length}-nt / ${bottomOligo.length}-nt complementary oligos matching ${enzymeList.join('+')} sticky ends and verified duplex ligation.`
    );

    return {
      success: Boolean(verification.passed),
      status: verification.status,
      method: 'oligo_annealing',
      enzymes: enzymeList,
      prependedG,
      repaired: prependedG,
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

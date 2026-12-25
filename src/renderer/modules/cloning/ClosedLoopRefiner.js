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
    enzymes = null,
    ggEnzyme = null,
    ggOverhangs = null,
    insertionPosition = null,
    overlapLength = 24,
    goal = 'expression',
    expectedProtein = null,
    fusionLeadingSeq = '',
    fusionTrailingSeq = '',
    stripStopCodon = false,
    allowDomestication = true,
    allowStrategyFallback = true,
    host = 'ecoli',
    maxIterations = 6,
    targetTm = 60.0,
    minPrimerLength = 18,
    maxPrimerLength = 28,
    database = null,
  } = {}) {
    const { Cloning, Designer, Planner, Verifier } = this._getDeps();
    const db = database || Cloning.enzymeDatabase();

    const vecSeq = Cloning.cleanSequence(vector?.sequence || vector, 'Vector');
    const vecTopology = vector?.topology || 'circular';
    const vecFeatures = Array.isArray(vector?.features) ? vector.features.map(f => ({ ...f })) : [];
    const vecName = vector?.name || 'vector';

    const rawInsSeq = Cloning.cleanSequence(insert?.sequence || insert, 'Insert');
    const insFeatures = Array.isArray(insert?.features) ? insert.features.map(f => ({ ...f })) : [];
    const insName = insert?.name || 'insert';

    // Plan initial strategy if method === 'auto' or gather alternate enzyme pairs for repair
    const plan = Planner.planStrategy({
      vector: { sequence: vecSeq, topology: vecTopology, features: vecFeatures },
      insert: { sequence: rawInsSeq },
      goal,
      insertionSite: insertionPosition,
      database: db,
    });

    const initialMethod =
      method && method !== 'auto'
        ? method
        : plan.recommended?.method || 'nebuilder';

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
    const fallbackGgEnzymes = [ggEnzyme, ggStrategy?.enzyme, 'BsaI', 'BsmBI', 'BbsI', 'SapI', 'PaqCI']
      .filter(Boolean)
      .filter((v, i, arr) => arr.indexOf(v) === i);

    // Working mutable refinement state
    const state = {
      method: initialMethod,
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
          : plan.strategies.find(s => s.method === 'nebuilder' || s.method === 'gibson')?.insertionPosition ||
            Math.floor(vecSeq.length / 2),
      overlapLength: Math.max(15, Math.min(45, Number(overlapLength) || 24)),
      overlapShift: 0,
      framePad5p: '',
      framePad3p: '',
      stripStopCodon: Boolean(stripStopCodon),
      workingInsertSeq: rawInsSeq,
      domesticationLog: [],
      excludePrimerPairs: [],
      minPrimerLength: Math.max(15, Number(minPrimerLength) || 18),
      maxPrimerLength: Math.max(22, Number(maxPrimerLength) || 28),
      targetTm: Number(targetTm) || 60.0,
      strategyEscalated: false,
      escalationReason: null,
    };

    const visitedStates = new Set();
    const iterations = [];
    let bestOutcome = null;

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
          pcrTemplate,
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
          actionsTaken: ['Converged: all 6 verification gates passed.'],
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
        // Attempt strategy escalation if allowed and not yet escalated
        if (allowStrategyFallback && state.method !== 'nebuilder') {
          state.method = 'nebuilder';
          state.strategyEscalated = true;
          state.escalationReason = `Escalated from ${initialMethod} to NEBuilder HiFi seamless assembly due to unresolved diagnostics: ${diagCodes.join(', ')}`;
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
      verification: {
        status: 'fail',
        passed: false,
        failCount: 1,
        warnCount: 0,
        passCount: 0,
        checks: [],
        diagnostics: [],
      },
    };

    return {
      success: Boolean(final.construct && final.verification.passed),
      status: final.verification.status,
      method: final.method,
      initialMethod,
      strategyEscalated: state.strategyEscalated,
      escalationReason: state.escalationReason,
      repaired: iterations.length > 1 && Boolean(final.verification.passed),
      totalIterations: iterations.length,
      iterations,
      construct: final.construct,
      primers: final.primers,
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

  static _designAndSimulateOnce({
    state,
    vecSeq,
    vecTopology,
    vecFeatures,
    vecName,
    insSeq,
    insFeatures,
    insName,
    pcrTemplate,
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
    let construct = null;
    let fusionStart = null;
    let fusionEnd = null;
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
      if (construct.insertInterval) {
        // Skip the left enzyme cut overhang + frame pad to locate insert ORF start if no leading fusion seq
        const leftAfterCut = leftEnz.recognition.length - leftEnz.topCut;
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

      // Prepare acceptor vector: if vector already has 2 Type IIS sites use it directly;
      // otherwise linearize at insertionPosition with outward Type IIS adapters.
      const existingVecCuts = Cloning.findCuts(vecSeq, [enzyme.name], db, { topology: vecTopology });
      let acceptorPart;
      if (existingVecCuts.length === 2) {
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

      const insPos = construct.sequence.indexOf(insSeq);
      if (insPos !== -1) {
        fusionStart = insPos + 1 - framePad5p.length;
        fusionEnd = insPos + insSeq.length;
      }
    } else {
      // Seamless overlap assembly: nebuilder / gibson / in_fusion / overlap_pcr
      const pos0 = ((state.insertionPosition - 1 + state.overlapShift) % vecSeq.length + vecSeq.length) % vecSeq.length;
      const linearizedVec = vecSeq.slice(pos0) + vecSeq.slice(0, pos0);
      const mappedVecFeatures = Cloning._mapFeaturesToFragment(
        vecFeatures,
        vecSeq.length,
        pos0,
        vecSeq.length,
        true,
        0
      ).mapped;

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

      if (fusionLeadingSeq) {
        const leadIdx = construct.sequence.indexOf(fusionLeadingSeq.toUpperCase());
        if (leadIdx !== -1) {
          fusionStart = leadIdx + 1;
          fusionEnd = leadIdx + fusionLeadingSeq.length + framePad5p.length + insSeq.length + fusionTrailingSeq.length;
        }
      } else {
        const insIdx = construct.sequence.indexOf(insSeq);
        if (insIdx !== -1) {
          fusionStart = insIdx + 1 - framePad5p.length;
          fusionEnd = insIdx + insSeq.length + fusionTrailingSeq.length;
        }
      }
    }

    // 3. INDEPENDENT 6-GATE VERIFICATION
    const verification = Verifier.verify({
      construct,
      method,
      vector: { sequence: vecSeq, topology: vecTopology },
      insert: { sequence: insSeq },
      primers: designedPair,
      pcrResult,
      expectedTopology: 'circular',
      expectedProtein,
      fusionCdsStart: fusionStart,
      fusionCdsEnd: fusionEnd,
      enzymes: method === 'restriction_insertion' ? state.enzymes : [state.ggEnzyme],
      database: db,
    });

    return {
      construct,
      primers: designedPair,
      pcrResult,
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

    // 2. Premature stop codon in C-terminal fusion -> strip native stop codon
    if (codes.has('PREMATURE_STOP_CODON') && !state.stripStopCodon) {
      if (/^(TAA|TAG|TGA)$/.test(state.workingInsertSeq.slice(-3))) {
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
          const dom = Planner.domesticateSequence(state.workingInsertSeq, state.enzymes, { host, database: db });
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
        const dom = Planner.domesticateSequence(state.workingInsertSeq, [state.ggEnzyme], { host, database: db });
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
      if (attempt.primers?.forward?.sequence && attempt.primers?.reverse?.sequence) {
        const key = `${attempt.primers.forward.sequence}|${attempt.primers.reverse.sequence}`;
        if (!state.excludePrimerPairs.includes(key)) {
          state.excludePrimerPairs.push(key);
          changed = true;
        }
      }
      if (codes.has('OFF_TARGET_AMPLICON') && state.minPrimerLength < 24) {
        state.minPrimerLength += 2;
        state.maxPrimerLength = Math.max(state.maxPrimerLength, state.minPrimerLength + 6);
        actionsTaken.push(`Excluded off-target primer pair and raised min annealing length to ${state.minPrimerLength} nt.`);
        changed = true;
      } else if (changed) {
        actionsTaken.push('Excluded failing primer pair and advanced to next ranked thermodynamic candidate.');
      }
    }

    return changed;
  }
}

if (typeof window !== 'undefined') window.ClosedLoopRefiner = ClosedLoopRefiner;
if (typeof module !== 'undefined' && module.exports) module.exports = ClosedLoopRefiner;

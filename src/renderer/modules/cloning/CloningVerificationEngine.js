'use strict';

/**
 * CloningVerificationEngine - Independent 6-gate in-silico verification suite
 * for molecular cloning designs and simulated constructs.
 *
 * Emits structured pass/warn/fail gate reports and machine-readable diagnostic
 * codes that drive ClosedLoopRefiner for autonomous design improvement.
 */
class CloningVerificationEngine {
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
    const GelService =
      typeof window !== 'undefined' && window.GelElectrophoresisService
        ? window.GelElectrophoresisService
        : require('../chat/services/GelElectrophoresisService');
    return { Cloning, Designer, Planner, GelService };
  }

  /**
   * Run all 6 verification gates against a simulated construct and its design context.
   */
  static verify({
    construct,
    method = null,
    vector = null,
    insert = null,
    primers = null,
    primerPairs = null,
    pcrResult = null,
    pcrResults = null,
    expectedTopology = 'circular',
    expectedProtein = null,
    fusionCdsStart = null,
    fusionCdsEnd = null,
    fusionStrand = 1,
    cdsTargets = null,
    enzymes = null,
    diagnosticEnzymes = null,
    tmConditions = null,
    maxTmDiffC = null,
    database = null,
  } = {}) {
    if (!construct?.sequence) {
      throw new Error('Verification requires a construct with a DNA sequence.');
    }

    const constructLength = construct.sequence.length;
    const { Cloning, Designer, Planner, GelService } = this._getDeps();
    const db = database || Cloning.enzymeDatabase();
    const checks = [];
    const diagnostics = [];
    const warnTmDiffLimit =
      maxTmDiffC !== null && maxTmDiffC !== undefined && maxTmDiffC !== '' && Number.isFinite(Number(maxTmDiffC)) && Number(maxTmDiffC) > 0
        ? Number(maxTmDiffC)
        : 3;
    const failTmDiffLimit = Math.max(warnTmDiffLimit + 2, 6);
    const thermoOptions = tmConditions && typeof tmConditions === 'object' ? { ...tmConditions } : {};

    const addDiag = (code, gate, severity, message, repairHint, data = {}) => {
      diagnostics.push({ code, gate, severity, message, repairHint, data });
    };

    // -------------------------------------------------------------------------
    // Gate 1: Molecular structure, orientation & reading frame / translation
    // -------------------------------------------------------------------------
    const g1Issues = [];
    if (expectedTopology && construct.topology !== expectedTopology) {
      g1Issues.push('wrong_topology');
      addDiag(
        'WRONG_TOPOLOGY',
        'G1_structure_and_frame',
        'fail',
        `Construct topology is "${construct.topology}", expected "${expectedTopology}".`,
        'Ensure circular closure or compatible vector/insert ends.'
      );
    }
    if (construct.reversed === true) {
      g1Issues.push('inverted_insert');
      addDiag(
        'INVERTED_INSERT',
        'G1_structure_and_frame',
        'fail',
        'Insert ligated in reverse orientation relative to design intent.',
        'Swap enzyme sites or use directional cloning/seamless homology arms.'
      );
    }

    let frameCheck = null;
    const isCircularConstruct = construct.topology === 'circular';
    const recordFrameDiagnostics = (check, cdsLabel = null) => {
      if (check.valid) return;
      g1Issues.push('translation_invalid');
      const labelPrefix = cdsLabel ? ` in CDS "${cdsLabel}"` : '';
      const extraData = cdsLabel ? { cdsName: cdsLabel } : {};
      if (check.detectedFrameOffset > 0) {
        addDiag(
          'FRAMESHIFT_AT_JUNCTION',
          'G1_structure_and_frame',
          'fail',
          `Target protein${labelPrefix} is out of frame (+${check.detectedFrameOffset} nt shift); insert ${check.suggestedPadBp} bp at the 5′ junction to restore reading frame.`,
          `Add ${check.suggestedPadBp} bp frame pad at 5′ junction.`,
          {
            ...extraData,
            detectedFrameOffset: check.detectedFrameOffset,
            suggestedPadBp: check.suggestedPadBp,
          }
        );
      } else if (check.hasPrematureStop) {
        addDiag(
          'PREMATURE_STOP_CODON',
          'G1_structure_and_frame',
          'fail',
          `Premature internal stop codon${labelPrefix} at amino acid #${check.prematureStopCodonIndex}.`,
          'Strip native stop codon before C-terminal fusion tag or fix junction codon.',
          {
            ...extraData,
            prematureStopCodonIndex: check.prematureStopCodonIndex,
          }
        );
      } else {
        addDiag(
          'PROTEIN_MISMATCH',
          'G1_structure_and_frame',
          'fail',
          `Translated construct sequence${labelPrefix} does not match the expected protein.`,
          'Inspect junction bases, orientation, and coding sequence boundaries.',
          {
            ...extraData,
            translatedPreview: check.translatedPreview,
          }
        );
      }
    };

    if (expectedProtein || (Number.isFinite(fusionCdsStart) && Number.isFinite(fusionCdsEnd))) {
      const targetStart = Number.isFinite(fusionCdsStart)
        ? fusionCdsStart
        : construct.insertInterval?.start || 1;
      const targetEnd = Number.isFinite(fusionCdsEnd)
        ? fusionCdsEnd
        : construct.insertInterval?.end || construct.sequence.length;
      frameCheck = Planner.verifyTranslationFrame(construct.sequence, {
        expectedProtein,
        cdsStart: targetStart,
        cdsEnd: targetEnd,
        strand: fusionStrand,
        circular: isCircularConstruct,
      });
      recordFrameDiagnostics(frameCheck);
    } else if (Array.isArray(cdsTargets) && cdsTargets.length > 0) {
      const validTargets = cdsTargets.filter(
        t => t && Number.isFinite(Number(t.cdsStart)) && Number.isFinite(Number(t.cdsEnd))
      );
      if (validTargets.length === 1) {
        const t = validTargets[0];
        frameCheck = {
          cdsName: t.name || 'CDS',
          ...Planner.verifyTranslationFrame(construct.sequence, {
            cdsStart: Number(t.cdsStart),
            cdsEnd: Number(t.cdsEnd),
            strand: t.strand === -1 || t.strand === '-' ? -1 : 1,
            circular: isCircularConstruct,
          }),
        };
        recordFrameDiagnostics(frameCheck, t.name || null);
      } else if (validTargets.length > 1) {
        const cdsChecks = validTargets.map((t, idx) => {
          const name = t.name || `CDS_${idx + 1}`;
          const res = Planner.verifyTranslationFrame(construct.sequence, {
            cdsStart: Number(t.cdsStart),
            cdsEnd: Number(t.cdsEnd),
            strand: t.strand === -1 || t.strand === '-' ? -1 : 1,
            circular: isCircularConstruct,
          });
          recordFrameDiagnostics(res, name);
          return {
            name,
            cdsStart: Number(t.cdsStart),
            cdsEnd: Number(t.cdsEnd),
            strand: t.strand === -1 || t.strand === '-' ? -1 : 1,
            ...res,
          };
        });
        frameCheck = {
          mode: 'multi_cds',
          valid: cdsChecks.every(c => c.valid),
          cdsCount: cdsChecks.length,
          cdsChecks,
          translatedLength: cdsChecks.reduce((sum, c) => sum + (c.translatedLength || 0), 0),
          startsWithMet: cdsChecks.every(c => c.startsWithMet),
          endsWithStop: cdsChecks.every(c => c.endsWithStop),
          hasPrematureStop: cdsChecks.some(c => c.hasPrematureStop),
        };
      }
    }

    const frameSummary = !frameCheck
      ? ''
      : frameCheck.mode === 'multi_cds'
        ? ` · ${frameCheck.cdsCount} CDS verified (${frameCheck.cdsChecks.map(c => `${c.name} ${c.translatedLength} aa`).join(', ')})`
        : ` · ORF verified (${frameCheck.translatedLength} aa)`;

    checks.push({
      gate: 'G1_structure_and_frame',
      name: 'Structure & Reading Frame',
      status: g1Issues.length === 0 ? 'pass' : 'fail',
      summary:
        g1Issues.length === 0
          ? `${constructLength.toLocaleString()} bp ${construct.topology}${frameSummary}`
          : `Failed: ${[...new Set(g1Issues)].join(', ')}`,
      metrics: { length: constructLength, topology: construct.topology, frameCheck },
    });

    // -------------------------------------------------------------------------
    // Gate 2: PCR specificity & multi-amplicon check
    // -------------------------------------------------------------------------
    let g2Status = ['oligo_annealing', 'gateway_lr'].includes(method) ? 'not_applicable' : 'not_evaluated';
    let g2Summary = g2Status === 'not_applicable' ? 'Outside this check’s scope.' : 'No evaluation recorded.';
    let g2Metrics = null;
    const normalizedPcrList = [];
    if (Array.isArray(pcrResults) && pcrResults.length > 0) {
      pcrResults.forEach((entry, idx) => {
        const res = entry?.pcrResult || entry;
        if (res?.sequence) {
          normalizedPcrList.push({
            label: entry?.label || entry?.part || `reaction_${idx + 1}`,
            pcr: res,
          });
        }
      });
    } else if (pcrResult?.sequence) {
      normalizedPcrList.push({ label: null, pcr: pcrResult });
    }

    if (method === 'mutagenesis' && !normalizedPcrList.length && construct?.primerBindingAudit) {
      const audit = construct.primerBindingAudit;
      const offF = Array.isArray(audit.offTargetForwardHits) ? audit.offTargetForwardHits.length : 0;
      const offR = Array.isArray(audit.offTargetReverseHits) ? audit.offTargetReverseHits.length : 0;
      g2Status = offF + offR > 0 ? 'fail' : 'pass';
      if (offF + offR > 0) {
        addDiag(
          'OFF_TARGET_AMPLICON',
          'G2_pcr_specificity',
          'fail',
          `Mutagenic primers have ${offF + offR} secondary high-affinity binding site(s) on the circular plasmid (F:${offF}, R:${offR}).`,
          'Extend or shift mutagenic primer annealing length to eliminate secondary plasmid binding.',
          { offTargetForward: offF, offTargetReverse: offR }
        );
      }
      g2Summary =
        g2Status === 'pass'
          ? `Whole-plasmid SDM binding verified (F:${audit.forwardHits} site, R:${audit.reverseHits} site, 0 off-targets)`
          : `Whole-plasmid SDM detected ${offF + offR} secondary binding site(s)`;
      g2Metrics = {
        mode: construct.mode || 'back_to_back',
        forwardHits: audit.forwardHits,
        reverseHits: audit.reverseHits,
        offTargetCount: offF + offR,
      };
    } else if (method === 'mutagenesis' && !normalizedPcrList.length) {
      g2Status = 'not_applicable';
      g2Summary = 'Outside this check’s scope.';
    }

    if (normalizedPcrList.length > 0) {
      g2Status = 'pass';
      let totalOffTargets = 0;
      let totalSelfPrimes = 0;
      const reactionMetrics = [];

      for (const { label, pcr } of normalizedPcrList) {
        const prefix = label ? `[${label}] ` : '';
        const offTargets = pcr.offTargetAmplicons || [];
        const selfPrimes = pcr.selfPrimingAmplicons || [];
        const tmDiff = pcr.thermodynamics?.tmDifference;
        totalOffTargets += offTargets.length;
        totalSelfPrimes += selfPrimes.length;

        if (offTargets.length > 0) {
          g2Status = 'fail';
          addDiag(
            'OFF_TARGET_AMPLICON',
            'G2_pcr_specificity',
            'fail',
            `${prefix}In-silico PCR produced ${offTargets.length} competing off-target amplicon(s) (${offTargets.map(a => `${a.length} bp`).join(', ')}).`,
            'Redesign primers with longer annealing cores or shifted binding positions.',
            { ...(label ? { reaction: label } : {}), offTargetAmplicons: offTargets }
          );
        }
        if (selfPrimes.length > 0) {
          g2Status = 'fail';
          addDiag(
            'SELF_PRIMING_AMPLICON',
            'G2_pcr_specificity',
            'fail',
            `${prefix}Single-primer self-priming detected (${selfPrimes.map(a => `${a.pairLabel}:${a.length} bp`).join(', ')}).`,
            'Exclude self-priming oligo and pick next ranked primer candidate.',
            { ...(label ? { reaction: label } : {}), selfPrimingAmplicons: selfPrimes }
          );
        }
        if (Number.isFinite(tmDiff) && tmDiff > failTmDiffLimit) {
          g2Status = 'fail';
          addDiag(
            'TM_MISMATCH_HIGH',
            'G2_pcr_specificity',
            'fail',
            `${prefix}Forward/reverse annealing Tm difference is ${tmDiff}°C (> ${failTmDiffLimit}°C).`,
            `Re-balance primer annealing lengths to achieve ΔTm <= ${warnTmDiffLimit}°C.`,
            { ...(label ? { reaction: label } : {}), tmDifference: tmDiff }
          );
        } else if (Number.isFinite(tmDiff) && tmDiff > warnTmDiffLimit) {
          if (g2Status === 'pass') g2Status = 'warn';
          addDiag(
            'TM_MISMATCH_HIGH',
            'G2_pcr_specificity',
            'warn',
            `${prefix}Forward/reverse annealing Tm difference is ${tmDiff}°C (> ${warnTmDiffLimit}°C).`,
            `Fine-tune primer length to bring ΔTm <= ${warnTmDiffLimit}°C.`,
            { ...(label ? { reaction: label } : {}), tmDifference: tmDiff }
          );
        }
        reactionMetrics.push({
          ...(label ? { label } : {}),
          ampliconLength: pcr.sequence.length,
          offTargetCount: offTargets.length,
          selfPrimingCount: selfPrimes.length,
          tmDifference: tmDiff,
        });
      }

      const maxObservedTmDiff = reactionMetrics.reduce(
        (m, r) => (Number.isFinite(r.tmDifference) && r.tmDifference > m ? r.tmDifference : m),
        -1
      );
      const tmSuffix =
        maxObservedTmDiff > warnTmDiffLimit ? `, max ΔTm ${maxObservedTmDiff}°C` : '';

      if (normalizedPcrList.length === 1 && !normalizedPcrList[0].label) {
        const only = reactionMetrics[0];
        g2Summary =
          g2Status === 'pass'
            ? `Unique ${only.ampliconLength} bp amplicon (0 off-targets` +
              (Number.isFinite(only.tmDifference) ? `, ΔTm ${only.tmDifference}°C)` : ')')
            : `${only.offTargetCount} off-target, ${only.selfPrimingCount} self-priming${tmSuffix}`;
        g2Metrics = only;
      } else {
        const sizes = reactionMetrics.map(r => (r.label ? `${r.label}: ${r.ampliconLength} bp` : `${r.ampliconLength} bp`)).join(', ');
        g2Summary =
          g2Status === 'pass'
            ? `${reactionMetrics.length} PCR reaction(s) verified (${sizes}; 0 off-targets)`
            : `${reactionMetrics.length} PCR reaction(s): ${totalOffTargets} off-target, ${totalSelfPrimes} self-priming${tmSuffix}`;
        g2Metrics = {
          reactionCount: reactionMetrics.length,
          offTargetCount: totalOffTargets,
          selfPrimingCount: totalSelfPrimes,
          ...(maxObservedTmDiff >= 0 ? { maxTmDifference: maxObservedTmDiff } : {}),
          reactions: reactionMetrics,
        };
      }
    }
    checks.push({
      gate: 'G2_pcr_specificity',
      name: 'PCR Specificity & Amplicon Uniqueness',
      status: g2Status,
      summary: g2Summary,
      metrics: g2Metrics,
    });

    // -------------------------------------------------------------------------
    // Gate 3: Full-length primer thermodynamics & dimer QC
    // -------------------------------------------------------------------------
    let g3Status = ['oligo_annealing', 'gateway_lr'].includes(method) ? 'not_applicable' : 'not_evaluated';
    let g3Summary = g3Status === 'not_applicable' ? 'Outside this check’s scope.' : 'No primers evaluated.';
    let g3Metrics = null;
    const normalizedPairs = [];
    if (Array.isArray(primerPairs) && primerPairs.length > 0) {
      primerPairs.forEach((pair, idx) => {
        if (pair?.forward?.sequence && pair?.reverse?.sequence) {
          normalizedPairs.push({
            label: pair.label || pair.part || `pair_${idx + 1}`,
            forward: pair.forward,
            reverse: pair.reverse,
          });
        }
      });
    } else if (primers?.forward?.sequence && primers?.reverse?.sequence) {
      normalizedPairs.push({ label: null, forward: primers.forward, reverse: primers.reverse });
    }

    if (normalizedPairs.length > 0) {
      g3Status = 'pass';
      const compactQc = q =>
        q
          ? {
              length: q.length,
              tm: q.tm,
              gcContent: q.gcContent,
              hairpinDeltaG: q.hairpin?.deltaG ?? null,
              hairpin3p: Boolean(q.hairpin?.involves3Prime),
              selfDimerDeltaG: q.selfDimer?.deltaG ?? null,
              selfDimer3p: Boolean(q.selfDimer?.involves3Prime),
              longestHomopolymer: q.repeats?.longestRun?.length ?? 0,
            }
          : null;

      const pairMetrics = [];
      for (const pair of normalizedPairs) {
        const prefix = pair.label ? `[${pair.label}] ` : '';
        const fSeq = pair.forward.sequence;
        const rSeq = pair.reverse.sequence;
        const fTail = pair.forward.fivePrimeTail || '';
        const rTail = pair.reverse.fivePrimeTail || '';
        const isOverlappingSdm =
          method === 'mutagenesis' &&
          (primers?.style === 'complementary_overlapping' || construct?.mode === 'overlapping');
        const qF = Designer.assessPrimerQuality(fSeq, { conditions: thermoOptions, fivePrimeTail: fTail });
        const qR = Designer.assessPrimerQuality(rSeq, { conditions: thermoOptions, fivePrimeTail: rTail });
        const hetero = isOverlappingSdm ? null : Designer.calculateDimer(fSeq, rSeq, thermoOptions);

        const checkHairpin = (sideLabel, hp) => {
          if (!hp?.flagged) return;
          const critical = hp.involves3Prime && hp.deltaG < -3.5;
          if (critical) g3Status = 'fail';
          else if (g3Status === 'pass') g3Status = 'warn';
          addDiag(
            'HAIRPIN_3P_CRITICAL',
            'G3_primer_thermodynamics',
            critical ? 'fail' : 'warn',
            `${prefix}${sideLabel} primer hairpin ΔG = ${hp.deltaG} kcal/mol${hp.involves3Prime ? ' (3′ end)' : ''}.`,
            'Select alternative primer length or adjust 5′ clamp/overlap.',
            { ...(pair.label ? { pair: pair.label } : {}), primer: sideLabel, hairpin: hp }
          );
        };
        checkHairpin('Forward', qF?.hairpin);
        checkHairpin('Reverse', qR?.hairpin);

        if (hetero?.flagged) {
          const critical = hetero.involves3Prime && hetero.deltaG < -6.5;
          if (critical) g3Status = 'fail';
          else if (g3Status === 'pass') g3Status = 'warn';
          addDiag(
            'HETERODIMER_3P_CRITICAL',
            'G3_primer_thermodynamics',
            critical ? 'fail' : 'warn',
            `${prefix}Primer pair hetero-dimer ΔG = ${hetero.deltaG} kcal/mol${hetero.involves3Prime ? ' (3′ extendable)' : ''}.`,
            'Pick next ranked primer pair without 3′-end complementarity.',
            { ...(pair.label ? { pair: pair.label } : {}), heteroDimer: hetero }
          );
        }

        for (const [sideLabel, q] of [
          ['Forward', qF],
          ['Reverse', qR],
        ]) {
          if (q?.selfDimer?.flagged) {
            const critical = q.selfDimer.involves3Prime && q.selfDimer.deltaG < -6.5;
            // Palindromic 6-bp restriction sites in a 5' tail (e.g., EcoRI GAATTC, BamHI GGATCC)
            // naturally self-pair at ~-5 to -8 kcal/mol without affecting 3'-end extension.
            // Only flag non-3'-end self-dimers when severe (< -9.5 kcal/mol).
            const moderateNon3p = !critical && q.selfDimer.deltaG < -9.5;
            if (critical) {
              g3Status = 'fail';
              addDiag(
                'SELFDIMER_CRITICAL',
                'G3_primer_thermodynamics',
                'fail',
                `${prefix}${sideLabel} primer 3′-extendable self-dimer ΔG = ${q.selfDimer.deltaG} kcal/mol.`,
                'Adjust primer annealing length to eliminate 3′-end self-complementarity.',
                { ...(pair.label ? { pair: pair.label } : {}), primer: sideLabel, selfDimer: q.selfDimer }
              );
            } else if (moderateNon3p) {
              if (g3Status === 'pass') g3Status = 'warn';
              addDiag(
                'SELFDIMER_MODERATE',
                'G3_primer_thermodynamics',
                'warn',
                `${prefix}${sideLabel} primer internal/5′ self-dimer ΔG = ${q.selfDimer.deltaG} kcal/mol.`,
                'Adjust 5′ protective bases or annealing length if PCR efficiency is low.',
                { ...(pair.label ? { pair: pair.label } : {}), primer: sideLabel, selfDimer: q.selfDimer }
              );
            }
          }
          if (q?.repeats?.longestRun?.length > 5) {
            if (g3Status === 'pass') g3Status = 'warn';
            addDiag(
              'HOMOPOLYMER_RUN',
              'G3_primer_thermodynamics',
              'warn',
              `${prefix}${sideLabel} primer contains a ${q.repeats.longestRun.length}-nt ${q.repeats.longestRun.base} homopolymer run.`,
              'Shift primer annealing boundary away from homopolymer.',
              { ...(pair.label ? { pair: pair.label } : {}), primer: sideLabel, repeat: q.repeats.longestRun }
            );
          }
        }

        pairMetrics.push({
          ...(pair.label ? { label: pair.label } : {}),
          forward: compactQc(qF),
          reverse: compactQc(qR),
          heteroDimer: hetero
            ? {
                deltaG: hetero.deltaG,
                length: hetero.length,
                involves3Prime: Boolean(hetero.involves3Prime),
                flagged: Boolean(hetero.flagged),
              }
            : null,
        });
      }

      if (normalizedPairs.length === 1 && !normalizedPairs[0].label) {
        const only = pairMetrics[0];
        const fSeq = normalizedPairs[0].forward.sequence;
        const rSeq = normalizedPairs[0].reverse.sequence;
        g3Summary =
          `Fwd Tm ${only.forward?.tm}°C (${fSeq.length} nt) · Rev Tm ${only.reverse?.tm}°C (${rSeq.length} nt)` +
          (only.heteroDimer ? ` · Hetero-dimer ΔG ${only.heteroDimer.deltaG}` : '');
        g3Metrics = only;
      } else {
        const brief = pairMetrics
          .map(p => `${p.label || 'pair'}: ${p.forward?.tm ?? '?'}°C/${p.reverse?.tm ?? '?'}°C`)
          .join('; ');
        g3Summary = `${pairMetrics.length} primer pair(s) evaluated (${brief})`;
        g3Metrics = {
          pairCount: pairMetrics.length,
          pairs: pairMetrics,
        };
      }
    }
    checks.push({
      gate: 'G3_primer_thermodynamics',
      name: 'Primer Thermodynamics & Dimer QC',
      status: g3Status,
      summary: g3Summary,
      metrics: g3Metrics,
    });

    // -------------------------------------------------------------------------
    // Gate 4: Digest, ligation & Golden Gate fidelity
    // -------------------------------------------------------------------------
    let g4Status = 'not_applicable';
    let g4Summary = 'Outside this check’s scope.';
    const g4Metrics = {};

    if (method === 'golden_gate' || construct.fidelityScore !== undefined) {
      g4Status = Number.isFinite(construct.fidelityScore) ? 'pass' : 'not_evaluated';
      g4Metrics.fidelityScore = construct.fidelityScore;
      g4Metrics.overhangs = construct.overhangs;
      g4Metrics.residualSiteCount = construct.residualSiteCount;
      if ((construct.internalSites || []).length > 0) {
        g4Status = 'fail';
        addDiag(
          'INTERNAL_TYPE_IIS_SITE',
          'G4_digest_ligation_fidelity',
          'fail',
          `Internal ${construct.enzyme} site(s) detected in ${construct.internalSites.map(s => s.part).join(', ')}.`,
          'Run synonymous domestication on internal Type IIS sites or switch Type IIS enzyme.',
          { internalSites: construct.internalSites, enzyme: construct.enzyme }
        );
      }
      if ((construct.residualSiteCount || 0) > 0) {
        g4Status = 'fail';
        addDiag(
          'RESIDUAL_TYPE_IIS_SITE',
          'G4_digest_ligation_fidelity',
          'fail',
          `Final Golden Gate construct retains ${construct.residualSiteCount} ${construct.enzyme} recognition site(s).`,
          'Domesticate residual internal site or verify site orientation.',
          { residualSiteCount: construct.residualSiteCount, enzyme: construct.enzyme }
        );
      }
      if ((construct.palindromicOverhangs || []).length > 0) {
        g4Status = 'fail';
        addDiag(
          'PALINDROMIC_OVERHANG',
          'G4_digest_ligation_fidelity',
          'fail',
          `Palindromic Golden Gate overhang(s): ${construct.palindromicOverhangs.join(', ')}.`,
          'Replace palindromic overhangs with non-palindromic high-fidelity 4-bp overhangs.',
          { palindromicOverhangs: construct.palindromicOverhangs }
        );
      }
      if ((construct.duplicateOverhangs || []).length > 0) {
        g4Status = 'fail';
        addDiag(
          'DUPLICATE_OVERHANG',
          'G4_digest_ligation_fidelity',
          'fail',
          `Duplicate Golden Gate overhang(s): ${construct.duplicateOverhangs.join(', ')}.`,
          'Assign distinct orthogonal 4-bp overhangs to every junction.',
          { duplicateOverhangs: construct.duplicateOverhangs }
        );
      }
      if (Number.isFinite(construct.fidelityScore) && construct.fidelityScore < 85) {
        g4Status = 'fail';
        addDiag(
          'LOW_GG_FIDELITY',
          'G4_digest_ligation_fidelity',
          'fail',
          `Predicted Golden Gate ligation fidelity is ${construct.fidelityScore}% (< 85%).`,
          'Replace overhangs with orthogonal NEB high-fidelity overhang set.',
          { fidelityScore: construct.fidelityScore }
        );
      }
      g4Summary = `Golden Gate (${construct.enzyme}): fidelity ${construct.fidelityScore}%, residual sites ${construct.residualSiteCount || 0}`;
    } else if (method === 'restriction_insertion' || construct.ligationKind) {
      g4Metrics.ligationKind = construct.ligationKind || null;
      g4Metrics.enzymeCount = enzymes?.length || 0;
      g4Status = construct.ligationKind || (insert?.sequence && enzymes?.length) ? 'pass' : 'not_evaluated';
      if (insert?.sequence && Array.isArray(enzymes) && enzymes.length > 0) {
        const internalCuts = Cloning.findCuts(insert.sequence, enzymes, db, { topology: 'linear' });
        if (internalCuts.length > 0) {
          g4Status = 'fail';
          addDiag(
            'INTERNAL_ENZYME_SITE',
            'G4_digest_ligation_fidelity',
            'fail',
            `Insert contains ${internalCuts.length} internal ${[...new Set(internalCuts.map(c => c.enzyme))].join('/')} cut site(s).`,
            'Switch to insert-safe MCS enzymes, domesticate insert, or switch to NEBuilder/Gibson assembly.',
            { internalCuts }
          );
        }
      }
      if (construct.nonDirectional) {
        if (g4Status === 'pass') g4Status = 'warn';
        addDiag(
          'NON_DIRECTIONAL_RISK',
          'G4_digest_ligation_fidelity',
          'warn',
          'Cloning ends are non-directional (~50% reverse insertion risk).',
          'Prefer two non-compatible sticky-end enzymes or seamless assembly.'
        );
      }
      if (construct.vectorSelfLigationRisk) {
        if (g4Status === 'pass') g4Status = 'warn';
        addDiag(
          'VECTOR_SELF_LIGATION_RISK',
          'G4_digest_ligation_fidelity',
          'warn',
          'Linearized vector ends are mutually compatible (self-ligation risk).',
          'Dephosphorylate linearized vector with rSAP/CIP or use two non-compatible enzymes.'
        );
      }
      g4Summary = `Restriction ligation (${construct.ligationKind || 'sticky'})` +
        (construct.nonDirectional ? ' · non-directional warning' : ' · directional');
    }
    checks.push({
      gate: 'G4_digest_ligation_fidelity',
      name: 'Digest & Ligation Fidelity',
      status: g4Status,
      summary: g4Summary,
      metrics: g4Metrics,
    });

    // -------------------------------------------------------------------------
    // Gate 5: Homology overlap junction quality (Gibson / NEBuilder / In-Fusion)
    // -------------------------------------------------------------------------
    let g5Status = ['in_fusion', 'gibson', 'nebuilder', 'overlap_pcr'].includes(method) ? 'not_evaluated' : 'not_applicable';
    let g5Summary = g5Status === 'not_evaluated' ? 'No evaluation recorded.' : 'Not an overlap assembly.';
    const g5Metrics = {};
    if (Array.isArray(construct.junctions) && construct.junctions.length > 0 && construct.junctions[0].tm !== undefined) {
      g5Status = construct.junctions.every(j => Number.isFinite(j.tm)) ? 'pass' : 'not_evaluated';
      g5Metrics.junctions = construct.junctions;
      for (const j of construct.junctions) {
        if (Number.isFinite(j.tm) && j.tm < 45) {
          g5Status = 'fail';
          addDiag(
            'OVERLAP_TM_LOW',
            'G5_overlap_junctions',
            'fail',
            `Overlap ${j.from} → ${j.to} Tm is ${j.tm}°C (< 45°C).`,
            'Extend homology arm length by 4–8 bp.',
            { junction: j }
          );
        } else if (Number.isFinite(j.tm) && j.tm < 48) {
          if (g5Status === 'pass') g5Status = 'warn';
          addDiag(
            'OVERLAP_TM_LOW',
            'G5_overlap_junctions',
            'warn',
            `Overlap ${j.from} → ${j.to} Tm is ${j.tm}°C (< 48°C).`,
            'Extend homology arm by 2–4 bp for stronger isothermal annealing.',
            { junction: j }
          );
        } else if (Number.isFinite(j.tm) && j.tm > 72) {
          if (g5Status === 'pass') g5Status = 'warn';
          addDiag(
            'OVERLAP_TM_HIGH',
            'G5_overlap_junctions',
            'warn',
            `Overlap ${j.from} → ${j.to} Tm is ${j.tm}°C (> 72°C).`,
            'Shorten homology arm slightly to avoid secondary structure.',
            { junction: j }
          );
        }
        if (j.hairpin?.flagged) {
          const critical = j.hairpin.deltaG < -4.0;
          if (critical) g5Status = 'fail';
          else if (g5Status === 'pass') g5Status = 'warn';
          addDiag(
            'OVERLAP_HAIRPIN_CRITICAL',
            'G5_overlap_junctions',
            critical ? 'fail' : 'warn',
            `Overlap ${j.from} → ${j.to} forms a hairpin (ΔG = ${j.hairpin.deltaG} kcal/mol).`,
            'Slide homology overlap window or adjust arm length to disrupt hairpin.',
            { junction: j }
          );
        }
      }
      g5Summary = `${construct.junctions.length} overlap junction(s): Tm ${construct.junctions.map(j => `${j.tm}°C`).join(', ')}`;
    }
    checks.push({
      gate: 'G5_overlap_junctions',
      name: 'Overlap Junction Thermodynamics',
      status: g5Status,
      summary: g5Summary,
      metrics: g5Metrics,
    });

    // -------------------------------------------------------------------------
    // Gate 6: Diagnostic digest & agarose gel distinguishability
    // -------------------------------------------------------------------------
    const gelService = new GelService(null, null);
    const diagResult = this._findDiagnosticDigest(construct, vector, diagnosticEnzymes, db, Cloning, gelService);
    let g6Status = 'pass';
    let g6Summary = 'Diagnostic digest verified.';
    if (diagResult) {
      if (!diagResult.resolvable) {
        g6Status = 'warn';
        addDiag(
          'DIAGNOSTIC_BANDS_UNRESOLVABLE',
          'G6_diagnostic_gel',
          'warn',
          `Diagnostic digest (${diagResult.enzymes.join('+')}) produces closely spaced bands on ${diagResult.gelPercentage}% agarose.`,
          'Adjust agarose gel percentage or choose an alternative diagnostic cutter.',
          { diagnosticDigest: diagResult }
        );
      }
      if (vector?.sequence && !diagResult.distinguishesFromEmptyVector) {
        g6Status = 'warn';
        addDiag(
          'CANNOT_DISTINGUISH_EMPTY_VECTOR',
          'G6_diagnostic_gel',
          'warn',
          `Diagnostic digest (${diagResult.enzymes.join('+')}) does not clearly distinguish construct from empty vector.`,
          'Use an enzyme cutting inside both insert and vector backbone.'
        );
      }
      g6Summary =
        `${diagResult.enzymes.join('+')} on ${diagResult.gelPercentage}% gel: construct [${diagResult.constructBandsBp.join(', ')} bp]` +
        (diagResult.emptyVectorBandsBp ? ` vs vector [${diagResult.emptyVectorBandsBp.join(', ')} bp]` : '');
    } else {
      g6Status = 'warn';
      g6Summary = 'No suitable diagnostic restriction enzyme found among common cutters.';
    }
    checks.push({
      gate: 'G6_diagnostic_gel',
      name: 'Diagnostic Digest & Gel Resolvability',
      status: g6Status,
      summary: g6Summary,
      metrics: diagResult,
    });

    const count = status => checks.filter(check => check.status === status).length;
    const failCount = count('fail');
    const warnCount = count('warn');
    const passCount = count('pass');
    const notEvaluatedCount = count('not_evaluated');
    const notApplicableCount = count('not_applicable');
    const status = failCount ? 'fail' : notEvaluatedCount ? 'incomplete' : warnCount ? 'warn' : 'pass';
    // Keep diagnostic weights independent of the presentation counts.
    const penaltyScore = diagnostics.reduce((sum, d) => sum + (d.severity === 'fail' ? 100 : d.severity === 'warn' ? 10 : 0), 0);

    return {
      status,
      passed: failCount === 0 && notEvaluatedCount === 0,
      failCount,
      warnCount,
      passCount,
      notEvaluatedCount,
      notApplicableCount,
      penaltyScore,
      checks,
      diagnostics,
      recommendedDiagnosticDigest: diagResult,
      verifiedAt: new Date().toISOString(),
    };
  }

  /**
   * Reconcile Gate 6 (`G6_diagnostic_gel`) and aggregate verification counts
   * after an upgraded diagnostic digest optimization (e.g., Stage 3 of runWorkflow).
   */
  static reconcileDiagnosticDigestGate(verification, upgradedDigest, hasVector = false) {
    if (!verification || !upgradedDigest) return verification;
    const checks = Array.isArray(verification.checks) ? verification.checks.map(c => ({ ...c })) : [];
    const diagnostics = Array.isArray(verification.diagnostics)
      ? verification.diagnostics.filter(
          d => d?.gate !== 'G6_diagnostic_gel' && !['DIAGNOSTIC_BANDS_UNRESOLVABLE', 'CANNOT_DISTINGUISH_EMPTY_VECTOR'].includes(d?.code)
        )
      : [];

    let g6Status = 'pass';
    if (!upgradedDigest.resolvable) {
      g6Status = 'warn';
      diagnostics.push({
        code: 'DIAGNOSTIC_BANDS_UNRESOLVABLE',
        gate: 'G6_diagnostic_gel',
        severity: 'warn',
        message: `Diagnostic digest (${upgradedDigest.enzymes.join('+')}) produces closely spaced bands on ${upgradedDigest.gelPercentage}% agarose.`,
        repairHint: 'Adjust agarose gel percentage or choose an alternative diagnostic cutter.',
        data: { diagnosticDigest: upgradedDigest },
      });
    }
    if (hasVector && upgradedDigest.distinguishesFromEmptyVector === false) {
      g6Status = 'warn';
      diagnostics.push({
        code: 'CANNOT_DISTINGUISH_EMPTY_VECTOR',
        gate: 'G6_diagnostic_gel',
        severity: 'warn',
        message: `Diagnostic digest (${upgradedDigest.enzymes.join('+')}) does not clearly distinguish construct from empty vector.`,
        repairHint: 'Use an enzyme cutting inside both insert and vector backbone.',
      });
    }

    const g6Summary =
      `${upgradedDigest.enzymes.join('+')} on ${upgradedDigest.gelPercentage}% gel: construct [${(upgradedDigest.constructBandsBp || []).join(', ')} bp]` +
      (upgradedDigest.emptyVectorBandsBp ? ` vs vector [${upgradedDigest.emptyVectorBandsBp.join(', ')} bp]` : '');

    const g6Idx = checks.findIndex(c => c.gate === 'G6_diagnostic_gel');
    const g6Check = {
      gate: 'G6_diagnostic_gel',
      name: 'Diagnostic Digest & Gel Resolvability',
      status: g6Status,
      summary: g6Summary,
      metrics: upgradedDigest,
    };
    if (g6Idx >= 0) checks[g6Idx] = g6Check;
    else checks.push(g6Check);

    const count = s => checks.filter(c => c.status === s).length;
    const failCount = count('fail');
    const warnCount = count('warn');
    const passCount = count('pass');
    const notEvaluatedCount = count('not_evaluated');
    const notApplicableCount = count('not_applicable');
    const status = failCount ? 'fail' : notEvaluatedCount ? 'incomplete' : warnCount ? 'warn' : 'pass';
    const penaltyScore = diagnostics.reduce((sum, d) => sum + (d.severity === 'fail' ? 100 : d.severity === 'warn' ? 10 : 0), 0);

    return {
      ...verification,
      status,
      passed: failCount === 0 && notEvaluatedCount === 0,
      failCount,
      warnCount,
      passCount,
      notEvaluatedCount,
      notApplicableCount,
      penaltyScore,
      checks,
      diagnostics,
      recommendedDiagnosticDigest: upgradedDigest,
    };
  }

  static _findDiagnosticDigest(construct, vector, explicitEnzymes, db, Cloning, gelService) {
    const candidateSets =
      Array.isArray(explicitEnzymes) && explicitEnzymes.length > 0
        ? [explicitEnzymes]
        : [
            ['EcoRI'], ['BamHI'], ['HindIII'], ['XhoI'], ['PstI'], ['KpnI'],
            ['SacI'], ['SalI'], ['EcoRV'], ['PvuII'], ['NcoI'], ['XbaI'],
            ['EcoRI', 'HindIII'], ['BamHI', 'XhoI'],
          ];

    let best = null;
    for (const enzymes of candidateSets) {
      let cDigest;
      try {
        cDigest = Cloning.digest(construct.sequence, enzymes, {
          topology: construct.topology,
          database: db,
          allowNoCuts: true,
        });
      } catch {
        continue;
      }
      if (cDigest.events.length === 0 || cDigest.events.length > 6) continue;
      const cSizes = cDigest.fragments.map(f => f.top.length).sort((a, b) => b - a);

      let vSizes = null;
      if (vector?.sequence) {
        const vDigest = Cloning.digest(vector.sequence, enzymes, {
          topology: vector.topology || 'circular',
          database: db,
          allowNoCuts: true,
        });
        vSizes = vDigest.fragments.map(f => f.top.length).sort((a, b) => b - a);
      }

      const maxFrag = Math.max(...cSizes, ...(vSizes || [0]));
      const gelPercentage = maxFrag > 8000 ? 0.8 : maxFrag < 1500 ? 1.5 : 1.0;
      const lanes = [{ label: 'Construct', fragments: cSizes, topology: 'linear' }];
      if (vSizes) lanes.push({ label: 'Empty Vector', fragments: vSizes, topology: 'linear' });

      const gelConfig = gelService._getGelConfig(gelPercentage);
      const cBands = gelService._calculateBands(cSizes, gelConfig, { topology: 'linear' });
      const res = gelService._analyzeLaneResolution(cBands, gelConfig);

      let distinguishes = true;
      if (vSizes) {
        const vBands = gelService._calculateBands(vSizes, gelConfig, { topology: 'linear' });
        const comp = gelService._compareLanes([
          { label: 'Construct', bands: cBands },
          { label: 'Empty Vector', bands: vBands },
        ]);
        distinguishes = Boolean(comp[0]?.distinguishable);
      }

      const score =
        (res.resolvable ? 50 : 0) +
        (res.inEffectiveRange ? 20 : 0) +
        (distinguishes ? 40 : 0) +
        (cSizes.length >= 2 && cSizes.length <= 4 ? 15 : 5) -
        enzymes.length * 3;

      if (!best || score > best.score) {
        best = {
          enzymes,
          gelPercentage,
          constructBandsBp: cSizes,
          emptyVectorBandsBp: vSizes,
          resolvable: res.resolvable,
          inEffectiveRange: res.inEffectiveRange,
          distinguishesFromEmptyVector: distinguishes,
          score,
        };
      }
      if (score >= 120) break;
    }
    return best;
  }
}

if (typeof window !== 'undefined') window.CloningVerificationEngine = CloningVerificationEngine;
if (typeof module !== 'undefined' && module.exports) module.exports = CloningVerificationEngine;

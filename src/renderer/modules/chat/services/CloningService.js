// @ts-check
/**
 * CloningService - Unified ChatBox / MCP / CLI service for autonomous molecular
 * cloning design, in-silico simulation, 6-gate verification, closed-loop
 * automatic refinement, and persistent construct artifact management.
 */
class CloningService {
  constructor(app, chatManager) {
    this.app = app;
    this.chatManager = chatManager;
    this._store = null;
  }

  _getModules() {
    const CloningOperations =
      typeof window !== 'undefined' && window.CloningOperations
        ? window.CloningOperations
        : require('../../CloningOperations');
    const PrimerDesigner =
      typeof window !== 'undefined' && window.PrimerDesigner
        ? window.PrimerDesigner
        : require('../../PrimerDesigner');
    const CloningArtifactStore =
      typeof window !== 'undefined' && window.CloningArtifactStore
        ? window.CloningArtifactStore
        : require('../../cloning/CloningArtifactStore');
    const CloningStrategyPlanner =
      typeof window !== 'undefined' && window.CloningStrategyPlanner
        ? window.CloningStrategyPlanner
        : require('../../cloning/CloningStrategyPlanner');
    const CloningVerificationEngine =
      typeof window !== 'undefined' && window.CloningVerificationEngine
        ? window.CloningVerificationEngine
        : require('../../cloning/CloningVerificationEngine');
    const ClosedLoopRefiner =
      typeof window !== 'undefined' && window.ClosedLoopRefiner
        ? window.ClosedLoopRefiner
        : require('../../cloning/ClosedLoopRefiner');
    const CloningProtocolGenerator =
      typeof window !== 'undefined' && window.CloningProtocolGenerator
        ? window.CloningProtocolGenerator
        : require('../../cloning/CloningProtocolGenerator');
    const ExperimentDesignEngine =
      typeof window !== 'undefined' && window.ExperimentDesignEngine
        ? window.ExperimentDesignEngine
        : require('../../cloning/ExperimentDesignEngine');
    return {
      CloningOperations,
      PrimerDesigner,
      CloningArtifactStore,
      CloningStrategyPlanner,
      CloningVerificationEngine,
      ClosedLoopRefiner,
      CloningProtocolGenerator,
      ExperimentDesignEngine,
    };
  }

  get store() {
    if (!this._store) {
      const { CloningArtifactStore } = this._getModules();
      if (this.app?.cloningArtifactStore) {
        this._store = this.app.cloningArtifactStore;
      } else {
        this._store = new CloningArtifactStore({ sidecarManager: this.app?.sidecarManager || null });
        if (this.app) this.app.cloningArtifactStore = this._store;
      }
    }
    return this._store;
  }

  async _resolveRef(ref, fallbackFieldName = 'record', toolName = 'design_and_verify_cloning') {
    try {
      return await this.store.resolveSequenceRefAsync(ref, this.app, { toolName });
    } catch (error) {
      throw new Error(`Failed to resolve ${fallbackFieldName}: ${error.message}`);
    }
  }

  async _resolveProtocols(params = {}, { method = null, partCount = 1 } = {}) {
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
        method: method || params.method || null,
        partCount,
        protocolPreset: params.protocolPreset || null,
        protocolIds: Array.isArray(params.protocolIds) ? params.protocolIds : null,
        referencedProtocolIds: turnRefs,
        pcrProtocolId: params.pcrProtocolId || null,
        assemblyProtocolId: params.assemblyProtocolId || null,
        digestProtocolId: params.digestProtocolId || null,
        mutagenesisProtocolId: params.mutagenesisProtocolId || null,
        crisprProtocolId: params.crisprProtocolId || null,
        transformationProtocolId: params.transformationProtocolId || null,
      });
    } catch {
      return null;
    }
  }

  // --- plan_cloning_strategy ---

  async planCloningStrategy(params = {}) {
    const { CloningStrategyPlanner } = this._getModules();
    const vectorRef =
      params.vector ||
      (params.vectorFilePath
        ? { filePath: params.vectorFilePath }
        : params.vectorChromosome
          ? { chromosome: params.vectorChromosome }
          : null);
    const insertRef =
      params.insert ||
      (Array.isArray(params.parts) && params.parts.length === 1 ? params.parts[0] : null) ||
      (params.insertFilePath && Array.isArray(params.insertGeneNames) && params.insertGeneNames.length
        ? { filePath: params.insertFilePath, geneNames: params.insertGeneNames }
        : params.insertFilePath && params.insertGeneName
          ? { filePath: params.insertFilePath, geneName: params.insertGeneName }
          : params.insertFilePath
            ? { filePath: params.insertFilePath }
            : Array.isArray(params.insertGeneNames) && params.insertGeneNames.length
              ? { geneNames: params.insertGeneNames, chromosome: params.insertChromosome }
              : params.insertGeneName
                ? { geneName: params.insertGeneName, chromosome: params.insertChromosome }
                : params.insertSequence
                  ? { sequence: params.insertSequence, name: params.insertName || 'insert' }
                  : null);

    const vector = await this._resolveRef(vectorRef, 'vector', 'plan_cloning_strategy');

    if (Array.isArray(params.parts) && params.parts.length >= 2) {
      const resolvedParts = await Promise.all(
        params.parts.map((part, idx) => this._resolveRef(part, `part ${idx + 1}`, 'plan_cloning_strategy'))
      );
      const combinedInsert = {
        name: resolvedParts.map(p => p.name).join('+'),
        sequence: resolvedParts.map(p => p.sequence).join(''),
        topology: 'linear',
        features: resolvedParts.flatMap(p => p.features || []),
        partCount: resolvedParts.length,
      };
      const resolvedProtocols = await this._resolveProtocols(params, {
        method: null,
        partCount: resolvedParts.length,
      });
      const favoriteIds = this.chatManager?.services?.protocol?.getFavoriteIds?.() || [];
      return CloningStrategyPlanner.planStrategy({
        vector,
        insert: combinedInsert,
        partCount: resolvedParts.length,
        vectorPreparation: params.vectorPreparation || 'auto',
        goal: params.goal || 'expression',
        preferredMethods: params.preferredMethods,
        insertionSite: params.insertionSite,
        protocols: resolvedProtocols,
        favoriteProtocolIds: favoriteIds,
      });
    }

    if (!insertRef) {
      throw new Error(
        'insert (or insertGeneName / insertGeneNames / insertSequence / insertFilePath) or parts[] is required.'
      );
    }

    const insert = await this._resolveRef(insertRef, 'insert', 'plan_cloning_strategy');
    const resolvedProtocols = await this._resolveProtocols(params, { method: null, partCount: 1 });
    const favoriteIds = this.chatManager?.services?.protocol?.getFavoriteIds?.() || [];

    return CloningStrategyPlanner.planStrategy({
      vector,
      insert,
      partCount: 1,
      vectorPreparation: params.vectorPreparation || 'auto',
      goal: params.goal || 'expression',
      preferredMethods: params.preferredMethods,
      insertionSite: params.insertionSite,
      protocols: resolvedProtocols,
      favoriteProtocolIds: favoriteIds,
    });
  }

  /**
   * Run duplicate-name detection & disambiguation against the active PrimerManager
   * (and within the current batch) for any primer list produced by cloning, PCR,
   * mutagenesis, multi-part assembly, or verification workflows.
   */
  _resolvePrimerEntryNames(primerEntries = []) {
    if (!Array.isArray(primerEntries) || !primerEntries.length) {
      return { primers: primerEntries || [], conflicts: [], hasConflicts: false };
    }
    const manager = this.app?.primerManager;
    if (manager && typeof manager.checkPrimerNames === 'function') {
      const check = manager.checkPrimerNames(primerEntries);
      const resolved = primerEntries.map((entry, idx) => {
        const info = check.items[idx];
        if (!info) return entry;
        return {
          ...entry,
          name: info.name || entry.name,
          ...(info.renamed ? { requestedName: info.requestedName, renamedFrom: info.requestedName } : {}),
          ...(info.sameSequencePrimer ? { existingLibraryMatch: info.sameSequencePrimer } : {}),
          ...(info.conflict ? { conflictingPrimer: info.conflictingPrimer } : {}),
        };
      });
      return {
        primers: resolved,
        conflicts: check.conflicts,
        hasConflicts: check.hasConflicts,
      };
    }

    // Fallback when PrimerManager is not attached: guarantee in-batch uniqueness
    const used = new Map();
    const conflicts = [];
    const resolved = primerEntries.map(entry => {
      const requestedName = String(entry?.name || '').trim();
      const seq = String(entry?.sequence || '').toUpperCase().replace(/[^ACGTN]/g, '');
      const lower = requestedName.toLowerCase();
      if (!lower || !used.has(lower) || (seq && used.get(lower) === seq)) {
        if (lower) used.set(lower, seq);
        return entry;
      }
      const match = requestedName.match(/^(.*)_(\d+)$/);
      const stem = match ? match[1] : requestedName;
      let idx = match ? Number.parseInt(match[2], 10) + 1 : 2;
      while (used.has(`${stem}_${idx}`.toLowerCase())) idx += 1;
      const nextName = `${stem}_${idx}`;
      used.set(nextName.toLowerCase(), seq);
      conflicts.push({
        requestedName,
        name: nextName,
        renamed: true,
        conflict: true,
        role: entry?.role || null,
      });
      return { ...entry, name: nextName, requestedName, renamedFrom: requestedName };
    });
    return { primers: resolved, conflicts, hasConflicts: conflicts.length > 0 };
  }

  _resolveVerificationPrimerNames(verificationPrimers) {
    if (!verificationPrimers || typeof verificationPrimers !== 'object') {
      return { verificationPrimers, conflicts: [], hasConflicts: false };
    }
    const entries = [];
    const refs = [];
    if (Array.isArray(verificationPrimers.colonyPcrPairs)) {
      verificationPrimers.colonyPcrPairs.forEach((pair, idx) => {
        const base = String(pair?.type || pair?.label || `ColPCR_${idx + 1}`)
          .replace(/[^a-zA-Z0-9._-]+/g, '_')
          .replace(/^_+|_+$/g, '');
        if (pair?.forward?.sequence) {
          entries.push({ role: 'colony_pcr_forward', name: pair.forward.name || `${base}_F`, sequence: pair.forward.sequence });
          refs.push({ target: pair.forward });
        }
        if (pair?.reverse?.sequence) {
          entries.push({ role: 'colony_pcr_reverse', name: pair.reverse.name || `${base}_R`, sequence: pair.reverse.sequence });
          refs.push({ target: pair.reverse });
        }
      });
    }
    if (Array.isArray(verificationPrimers.sangerPrimers)) {
      verificationPrimers.sangerPrimers.forEach((sp, idx) => {
        if (sp?.sequence) {
          entries.push({ role: 'sanger', name: sp.name || `Seq_Primer_${idx + 1}`, sequence: sp.sequence });
          refs.push({ target: sp });
        }
      });
    }
    if (!entries.length) {
      return { verificationPrimers, conflicts: [], hasConflicts: false };
    }
    const resolved = this._resolvePrimerEntryNames(entries);
    resolved.primers.forEach((item, idx) => {
      const target = refs[idx]?.target;
      if (!target) return;
      target.name = item.name;
      if (item.renamedFrom) target.renamedFrom = item.renamedFrom;
      if (item.existingLibraryMatch) target.existingLibraryMatch = item.existingLibraryMatch;
      if (item.conflictingPrimer) target.conflictingPrimer = item.conflictingPrimer;
    });
    return {
      verificationPrimers,
      conflicts: resolved.conflicts,
      hasConflicts: resolved.hasConflicts,
    };
  }

  // --- design_cloning_primers ---

  async designCloningPrimers(params = {}) {
    const { PrimerDesigner, CloningOperations } = this._getModules();
    const insertFilePath = params.filePath || params.insertFilePath;
    const insertRef =
      params.insert ||
      (insertFilePath
        ? {
            filePath: insertFilePath,
            ...(Array.isArray(params.geneNames) && params.geneNames.length ? { geneNames: params.geneNames } : {}),
            ...(params.geneName ? { geneName: params.geneName } : {}),
            ...(params.start !== undefined ? { start: params.start } : {}),
            ...(params.end !== undefined ? { end: params.end } : {}),
            ...(params.upstreamBp !== undefined ? { upstreamBp: params.upstreamBp } : {}),
            ...(params.downstreamBp !== undefined ? { downstreamBp: params.downstreamBp } : {}),
          }
        : Array.isArray(params.geneNames) && params.geneNames.length
          ? {
              geneNames: params.geneNames,
              chromosome: params.chromosome,
              ...(params.upstreamBp !== undefined ? { upstreamBp: params.upstreamBp } : {}),
              ...(params.downstreamBp !== undefined ? { downstreamBp: params.downstreamBp } : {}),
            }
          : params.geneName
            ? {
                geneName: params.geneName,
                chromosome: params.chromosome,
                ...(params.upstreamBp !== undefined ? { upstreamBp: params.upstreamBp } : {}),
                ...(params.downstreamBp !== undefined ? { downstreamBp: params.downstreamBp } : {}),
              }
            : params.insertSequence
              ? { sequence: params.insertSequence }
              : null);
    if (!insertRef) {
      throw new Error('insert (or geneName / geneNames / filePath / insertSequence) is required.');
    }
    const insert = await this._resolveRef(insertRef, 'insert', 'design_cloning_primers');
    const db = CloningOperations.enzymeDatabase();

    let leftRecognition = params.leftRecognition;
    let rightRecognition = params.rightRecognition;
    if (params.leftEnzyme && !leftRecognition) {
      leftRecognition = CloningOperations.resolveEnzyme(params.leftEnzyme, db).recognition;
    }
    if (params.rightEnzyme && !rightRecognition) {
      rightRecognition = CloningOperations.resolveEnzyme(params.rightEnzyme, db).recognition;
    }
    let typeIIsRecognition = params.typeIIsRecognition;
    if (params.typeIIsEnzyme && !typeIIsRecognition) {
      typeIIsRecognition = CloningOperations.resolveEnzyme(params.typeIIsEnzyme, db).recognition;
    }

    const result = PrimerDesigner.designCloningPrimers(insert.sequence, {
      method: params.method || 'restriction',
      leftRecognition,
      rightRecognition,
      typeIIsRecognition,
      leftOverhang: params.leftOverhang,
      rightOverhang: params.rightOverhang,
      vectorLeftFlank: params.vectorLeftFlank,
      vectorRightFlank: params.vectorRightFlank,
      forwardTail: params.forwardTail,
      reverseTail: params.reverseTail,
      framePad5p: params.framePad5p,
      framePad3p: params.framePad3p,
      targetTm: params.targetTm,
      minPrimerLength: params.minPrimerLength,
      maxPrimerLength: params.maxPrimerLength,
      topN: params.topN || 5,
    });

    const nameResolution = result.best
      ? this._resolvePrimerEntryNames([
          ...(result.best.forward?.sequence
            ? [{ role: 'forward', name: params.forwardName || `${insert.name}_clone_F`, sequence: result.best.forward.sequence }]
            : []),
          ...(result.best.reverse?.sequence
            ? [{ role: 'reverse', name: params.reverseName || `${insert.name}_clone_R`, sequence: result.best.reverse.sequence }]
            : []),
        ])
      : { primers: [], conflicts: [], hasConflicts: false };
    if (result.best && nameResolution.primers.length) {
      const fwdResolved = nameResolution.primers.find(p => p.role === 'forward');
      const revResolved = nameResolution.primers.find(p => p.role === 'reverse');
      if (result.best.forward && fwdResolved) {
        result.best.forward.suggestedName = fwdResolved.existingLibraryMatch?.name || fwdResolved.name;
        if (fwdResolved.renamedFrom) result.best.forward.renamedFrom = fwdResolved.renamedFrom;
        if (fwdResolved.existingLibraryMatch) result.best.forward.existingLibraryMatch = fwdResolved.existingLibraryMatch;
      }
      if (result.best.reverse && revResolved) {
        result.best.reverse.suggestedName = revResolved.existingLibraryMatch?.name || revResolved.name;
        if (revResolved.renamedFrom) result.best.reverse.renamedFrom = revResolved.renamedFrom;
        if (revResolved.existingLibraryMatch) result.best.reverse.existingLibraryMatch = revResolved.existingLibraryMatch;
      }
    }

    return {
      success: Boolean(result.best),
      insertName: insert.name,
      insertLength: insert.sequence.length,
      ...result,
      ...(nameResolution.hasConflicts ? { primerNameConflicts: nameResolution.conflicts } : {}),
    };
  }

  _recommendPcrGelConfig(ampliconLengthBp) {
    const len = Number(ampliconLengthBp) || 0;
    const gelPercentage = len > 0 && len < 300 ? 2.0 : len < 800 ? 1.5 : len <= 4000 ? 1.0 : 0.8;
    const ladderType = len > 0 && len <= 1200 ? '100bp' : '1kb';
    return { gelPercentage, ladderType };
  }

  _buildPcrVerificationReport(product, primerEntries, resolvedProtocols = null) {
    const len = product?.sequence?.length || 0;
    const gcMatches = (product?.sequence || '').match(/[GC]/gi) || [];
    const gcPct = len ? Number(((gcMatches.length / len) * 100).toFixed(1)) : 0;
    const offTargets = Array.isArray(product?.offTargetAmplicons)
      ? product.offTargetAmplicons.length
      : Number(product?.offTargetAmplicons) || 0;
    const selfPriming = Array.isArray(product?.selfPrimingAmplicons)
      ? product.selfPrimingAmplicons.length
      : Number(product?.selfPrimingAmplicons) || 0;
    const ampliconCount = Number(product?.ampliconCount) || 1;
    const thermo = product?.thermodynamics || {};
    const checks = [];
    const diagnostics = [];

    // G1: Amplicon Integrity
    checks.push({
      gate: 'G1_amplicon_integrity',
      name: 'Amplicon Size & Sequence Integrity',
      status: len > 0 ? 'pass' : 'fail',
      summary: `${len} bp linear amplicon (GC ${gcPct}%, ${(product?.features || []).length} preserved feature(s))`,
    });

    // G2: PCR Specificity
    const specStatus = offTargets > 0 || selfPriming > 0 ? 'warn' : 'pass';
    checks.push({
      gate: 'G2_pcr_specificity',
      name: 'In-Silico PCR Specificity',
      status: specStatus,
      summary:
        specStatus === 'pass'
          ? `Unique ${len} bp amplicon (${ampliconCount} product, 0 off-target, 0 self-priming)`
          : `${ampliconCount} product(s): ${offTargets} off-target, ${selfPriming} self-priming amplicon(s)`,
    });
    if (offTargets > 0) {
      diagnostics.push({
        gate: 'G2_pcr_specificity',
        severity: 'warn',
        code: 'PCR_OFF_TARGET_AMPLICON',
        message: `Detected ${offTargets} additional off-target PCR amplicon(s) on the template.`,
        hint: 'Raise annealing temperature (touchdown PCR), use high-fidelity hot-start polymerase, or redesign primers in a unique flanking region.',
      });
    }
    if (selfPriming > 0) {
      diagnostics.push({
        gate: 'G2_pcr_specificity',
        severity: 'warn',
        code: 'PCR_SELF_PRIMING_AMPLICON',
        message: `Detected ${selfPriming} single-primer self-priming amplicon(s).`,
        hint: 'Shift primer binding site to eliminate inverted-repeat self-priming.',
      });
    }

    // G3: Primer Thermodynamics & Dimer QC
    const tmDiff = Number.isFinite(Number(thermo.tmDifference)) ? Number(thermo.tmDifference) : null;
    const fwdHp = thermo.forwardHairpin || null;
    const revHp = thermo.reverseHairpin || null;
    const hd = thermo.heteroDimer || null;
    let g3Status = 'pass';
    if (tmDiff !== null && tmDiff > 4.0) {
      g3Status = 'warn';
      diagnostics.push({
        gate: 'G3_primer_thermodynamics',
        severity: 'warn',
        code: 'PRIMER_TM_MISMATCH',
        message: `Forward/reverse annealing Tm difference is ${tmDiff.toFixed(1)} °C (> 4.0 °C).`,
        hint: 'Adjust primer lengths to bring ΔTm within ≤ 3 °C or run a gradient PCR.',
      });
    }
    if (hd?.flagged) {
      g3Status = hd.involves3Prime ? 'fail' : 'warn';
      diagnostics.push({
        gate: 'G3_primer_thermodynamics',
        severity: hd.involves3Prime ? 'fail' : 'warn',
        code: 'PRIMER_HETERO_DIMER',
        message: `Predicted hetero-dimer ΔG = ${hd.deltaG} kcal/mol (3'-end involved: ${Boolean(hd.involves3Prime)}).`,
        hint: 'Redesign one primer by shifting 2–5 nt to eliminate 3′-end complementarity.',
      });
    }
    for (const [label, hp] of [
      ['Forward', fwdHp],
      ['Reverse', revHp],
    ]) {
      if (hp?.flagged) {
        if (g3Status === 'pass') g3Status = 'warn';
        diagnostics.push({
          gate: 'G3_primer_thermodynamics',
          severity: 'warn',
          code: 'PRIMER_HAIRPIN_RISK',
          message: `${label} primer hairpin ΔG = ${hp.deltaG} kcal/mol (3'-end involved: ${Boolean(hp.involves3Prime)}).`,
          hint: 'Use hot-start polymerase / higher annealing temp or adjust primer length by 1–2 nt.',
        });
      }
    }
    const fTmStr = primerEntries[0]?.tm != null ? `${primerEntries[0].tm}°C` : '—';
    const rTmStr = primerEntries[1]?.tm != null ? `${primerEntries[1].tm}°C` : '—';
    checks.push({
      gate: 'G3_primer_thermodynamics',
      name: 'Primer Thermodynamics & Dimer QC',
      status: g3Status,
      summary: `F Tm ${fTmStr}, R Tm ${rTmStr}${tmDiff !== null ? `, ΔTm ${tmDiff.toFixed(1)}°C` : ''}${hd?.deltaG != null ? `, hetero-dimer ΔG ${hd.deltaG} kcal/mol` : ''}`,
    });

    // G4: Gel Resolvability
    const { gelPercentage, ladderType } = this._recommendPcrGelConfig(len);
    checks.push({
      gate: 'G4_gel_resolvability',
      name: 'Agarose Gel Resolvability',
      status: len >= 50 ? 'pass' : 'warn',
      summary: `Expected ${len} bp band cleanly resolved on ${gelPercentage}% agarose gel with ${ladderType === '100bp' ? '100 bp' : '1 kb'} ladder`,
    });

    const passCount = checks.filter(c => c.status === 'pass').length;
    const warnCount = checks.filter(c => c.status === 'warn').length;
    const failCount = checks.filter(c => c.status === 'fail').length;
    const status = failCount > 0 ? 'fail' : warnCount > 0 ? 'warn' : 'pass';
    return {
      status,
      passed: failCount === 0,
      passCount,
      warnCount,
      failCount,
      penaltyScore: failCount * 30 + warnCount * 10,
      checks,
      diagnostics,
      recommendedGelPercentage: gelPercentage,
      recommendedLadder: ladderType,
      protocolId: resolvedProtocols?.pcr?.id || null,
    };
  }

  // --- simulate_cloning ---

  async simulateCloning(params = {}) {
    const { CloningOperations, PrimerDesigner } = this._getModules();
    const operation = String(params.operation || params.method || '').trim();
    if (!operation) {
      throw new Error(
        'operation is required (restriction_insertion, golden_gate, pcr, gibson, nebuilder, in_fusion, overlap_pcr, mutagenesis, gateway, linear_ligation, ta_gc, topo, anneal).'
      );
    }

    const inputs = { ...(params.inputs || {}) };
    const parentIds = [];
    let ctx = { browser: this.app };
    let templateSourceFilePath = null;

    // Resolve template / vector context cleanly from constructId, chromosome, filePath, or direct sequence
    // Note: for operation === 'pcr', top-level params.topology describes the linear amplicon output rather
    // than overriding a circular plasmid template (required for circular inverse PCR simulation).
    const explicitTemplateTopology =
      (params.template && typeof params.template === 'object' && params.template.topology) ||
      (params.vector && typeof params.vector === 'object' && params.vector.topology) ||
      (inputs.circular === true ? 'circular' : null) ||
      null;
    if (params.template || params.vector || params.chromosome || params.constructId || params.templateFilePath) {
      const ref =
        params.template ||
        params.vector ||
        (params.templateFilePath
          ? { filePath: params.templateFilePath }
          : { constructId: params.constructId, chromosome: params.chromosome });
      const resolved = await this._resolveRef(ref, 'template/vector', 'simulate_cloning');
      templateSourceFilePath = resolved.sourceFilePath || this.app?.loadedGenomePath || null;
      ctx = {
        ...ctx,
        sequence: resolved.sequence,
        topology:
          operation === 'pcr'
            ? explicitTemplateTopology || resolved.topology
            : explicitTemplateTopology || params.topology || resolved.topology,
        chromosome: resolved.name,
        features: resolved.features,
      };
      if (resolved.sourceType === 'artifact' && resolved.sourceId) parentIds.push(resolved.sourceId);
    } else if (this.app?.currentChromosome && this.app?.currentSequence?.[this.app.currentChromosome]) {
      const resolved = await this._resolveRef(null, 'active record', 'simulate_cloning');
      templateSourceFilePath = resolved.sourceFilePath || this.app?.loadedGenomePath || null;
      ctx = {
        ...ctx,
        sequence: resolved.sequence,
        topology:
          operation === 'pcr'
            ? explicitTemplateTopology || resolved.topology
            : explicitTemplateTopology || params.topology || resolved.topology,
        chromosome: resolved.name,
        features: resolved.features,
      };
    }

    // Resolve insert if supplied as SequenceRef
    let insertSourceFilePath = null;
    if (params.insert) {
      const resolvedIns = await this._resolveRef(params.insert, 'insert', 'simulate_cloning');
      insertSourceFilePath = resolvedIns.sourceFilePath || null;
      inputs.insertSequence = resolvedIns.sequence;
      inputs.insertFeatures = resolvedIns.features;
      if (resolvedIns.topology === 'circular') inputs.insertTopology = 'circular';
      if (resolvedIns.sourceType === 'artifact' && resolvedIns.sourceId) parentIds.push(resolvedIns.sourceId);
    }

    // Resolve parts / fragments array of SequenceRefs for Golden Gate / Gibson / NEBuilder / In-Fusion / Ligation
    const rawParts = params.parts || params.fragments || inputs.parts || inputs.fragments;
    if (Array.isArray(rawParts)) {
      const resolvedParts = await Promise.all(
        rawParts.map(async (part, idx) => {
          if (
            typeof part === 'string' &&
            !this.store.get(part) &&
            !this.app?.currentSequence?.[part] &&
            !/\.(?:gb|gbk|genbank|fa|fasta|fna)(?:\.gz)?$/i.test(part.trim())
          ) {
            return part;
          }
          const resolved = await this._resolveRef(part, `part ${idx + 1}`, 'simulate_cloning');
          if (resolved.sourceType === 'artifact' && resolved.sourceId) parentIds.push(resolved.sourceId);
          return {
            name: (typeof part === 'object' && part?.name) || resolved.name,
            sequence: resolved.sequence,
            topology: (typeof part === 'object' && part?.topology) || resolved.topology,
            features: resolved.features,
          };
        })
      );
      if (operation === 'golden_gate') inputs.parts = resolvedParts;
      else inputs.fragments = resolvedParts;
    }

    // Copy flat convenience fields into inputs when callers pass them top-level
    for (const key of [
      'enzymes',
      'enzyme',
      'insertEnzymes',
      'forward',
      'reverse',
      'forwardTail',
      'reverseTail',
      'maxAmpliconLength',
      'minOverlap',
      'topology',
      'mode',
      'position',
      'length',
      'replacement',
      'circularize',
      'reaction',
      'vector',
      'vectorEnd',
      'insertEnd',
      'oligo1',
      'oligo2',
      'maxMismatches',
      'orientation',
      'backboneStrategy',
    ]) {
      if (params[key] !== undefined && inputs[key] === undefined) {
        inputs[key] = params[key];
      }
    }

    const product = CloningOperations.run(operation, inputs, ctx);
    const resolvedProtocols =
      operation === 'pcr' ? await this._resolveProtocols(params, { method: 'pcr', partCount: 1 }) : null;

    // Build structured primer entries & PCR verification report when simulating PCR
    const primerEntries = [];
    let pcrVerification = null;
    let pcrSelectionSource = null;
    let pcrPinnedProtocol = null;
    let pcrRecommendedTaC = null;
    if (operation === 'pcr') {
      const constructBase = params.name || product.name || 'pcr_amplicon';
      const fwdSeq = String(inputs.forward || '').toUpperCase().replace(/[^ACGTN]/g, '');
      const revSeq = String(inputs.reverse || '').toUpperCase().replace(/[^ACGTN]/g, '');
      const fwdTail = String(inputs.forwardTail || '').toUpperCase().replace(/[^ACGTN]/g, '');
      const revTail = String(inputs.reverseTail || '').toUpperCase().replace(/[^ACGTN]/g, '');
      const calcGc = s => (s.length ? Number((((s.match(/[GC]/g) || []).length / s.length) * 100).toFixed(1)) : null);
      const fwdTm =
        product.thermodynamics?.forwardAnnealTm ??
        (fwdSeq && PrimerDesigner?.calculateProperties ? PrimerDesigner.calculateProperties(fwdSeq).tm : null);
      const revTm =
        product.thermodynamics?.reverseAnnealTm ??
        (revSeq && PrimerDesigner?.calculateProperties ? PrimerDesigner.calculateProperties(revSeq).tm : null);
      if (fwdSeq) {
        primerEntries.push({
          role: 'forward',
          name: params.forwardName || `${constructBase}_F`,
          sequence: fwdSeq,
          fivePrimeTail: fwdTail,
          tm: fwdTm,
          gcContent: calcGc(fwdSeq),
        });
      }
      if (revSeq) {
        primerEntries.push({
          role: 'reverse',
          name: params.reverseName || `${constructBase}_R`,
          sequence: revSeq,
          fivePrimeTail: revTail,
          tm: revTm,
          gcContent: calcGc(revSeq),
        });
      }
      const pcrNameResolution = this._resolvePrimerEntryNames(primerEntries);
      primerEntries.splice(0, primerEntries.length, ...pcrNameResolution.primers);
      pcrVerification = this._buildPcrVerificationReport(product, primerEntries, resolvedProtocols);
      if (resolvedProtocols?.explicitSlots?.pcr && resolvedProtocols.pcr) {
        pcrSelectionSource =
          resolvedProtocols.sources?.pcr === 'turn_reference' ? 'user_protocol_reference' : 'protocol_pinned';
        pcrPinnedProtocol = {
          id: resolvedProtocols.pcr.id,
          name: resolvedProtocols.pcr.name,
          category: resolvedProtocols.pcr.category,
          method: 'pcr',
          source: resolvedProtocols.sources?.pcr || 'explicit_param',
        };
      } else if (resolvedProtocols?.explicitSlots?.transformation && resolvedProtocols.transformation) {
        pcrSelectionSource =
          resolvedProtocols.sources?.transformation === 'turn_reference'
            ? 'user_protocol_reference'
            : 'protocol_pinned';
        pcrPinnedProtocol = {
          id: resolvedProtocols.transformation.id,
          name: resolvedProtocols.transformation.name,
          category: resolvedProtocols.transformation.category,
          method: 'pcr',
          source: resolvedProtocols.sources?.transformation || 'explicit_param',
        };
      } else {
        pcrSelectionSource = 'auto_ranked';
      }
      const Evaluator =
        typeof window !== 'undefined' && window.ProtocolRecipeEvaluator
          ? window.ProtocolRecipeEvaluator
          : typeof require === 'function'
            ? require('../../protocol/ProtocolRecipeEvaluator')
            : null;
      const tms = [Number(fwdTm), Number(revTm)].filter(v => Number.isFinite(v) && v > 0);
      pcrRecommendedTaC =
        resolvedProtocols?.pcr && Evaluator && tms.length
          ? Evaluator.calculateRecommendedTa(tms, resolvedProtocols.pcr)
          : product.thermodynamics?.recommendedTa ?? null;
    }

    const artifact = this.store.save({
      name: params.name || product.name || `${operation}_product`,
      sequence: product.sequence,
      topology: product.topology,
      operation,
      features: product.features || [],
      primers: primerEntries,
      parentIds: [...new Set(parentIds)],
      summary: product.summary || [],
      detail: product.detail || [],
      warnings: product.warnings || [],
      verificationReport: pcrVerification,
      metadata: {
        location: product.location,
        ampliconCount: product.ampliconCount,
        offTargetAmplicons: product.offTargetAmplicons,
        selfPrimingAmplicons: product.selfPrimingAmplicons,
        thermodynamics: product.thermodynamics,
        overhangs: product.overhangs,
        junctions: product.junctions,
        fidelityScore: product.fidelityScore,
        nonDirectional: product.nonDirectional,
        vectorSelfLigationRisk: product.vectorSelfLigationRisk,
        insertInterval: product.insertInterval,
        leftEnd: product.leftEnd,
        rightEnd: product.rightEnd,
        residualSiteCount: product.residualSiteCount,
        ...(operation === 'pcr'
          ? {
              ampliconLengthBp: product.sequence.length,
              assayType: params.assayType || 'pcr',
              initialMethod: 'pcr',
              strategySelectionSource: pcrSelectionSource,
              pinnedProtocol: pcrPinnedProtocol,
              protocolIds: resolvedProtocols?.ids || null,
            }
          : {}),
        ...(templateSourceFilePath || insertSourceFilePath
          ? {
              sourceFiles: {
                ...(operation === 'pcr'
                  ? { insertFilePath: templateSourceFilePath }
                  : {
                      vectorFilePath: templateSourceFilePath,
                      insertFilePath: insertSourceFilePath,
                    }),
              },
            }
          : {}),
      },
    });

    return {
      success: true,
      constructId: artifact.constructId,
      sha256: artifact.sha256,
      name: artifact.name,
      length: artifact.length,
      topology: artifact.topology,
      operation,
      parentIds: artifact.parentIds,
      featureCount: artifact.features.length,
      summary: artifact.summary,
      detail: artifact.detail,
      warnings: artifact.warnings,
      metadata: artifact.metadata,
      ...(operation === 'pcr'
        ? {
            primers: primerEntries,
            verification: pcrVerification,
            strategySelectionSource: pcrSelectionSource,
            pinnedProtocol: pcrPinnedProtocol,
            recommendedTaC: pcrRecommendedTaC,
            recommendedGelPercentage: pcrVerification?.recommendedGelPercentage ?? 1.0,
            recommendedLadder: pcrVerification?.recommendedLadder ?? '1kb',
            protocolUsed: resolvedProtocols?.pcr
              ? {
                  id: resolvedProtocols.pcr.id,
                  name: resolvedProtocols.pcr.name,
                  vendor: resolvedProtocols.pcr.vendor,
                  source: resolvedProtocols.sources?.pcr || 'active_preset',
                }
              : null,
          }
        : {}),
      sequencePreview:
        artifact.sequence.length > 180
          ? `${artifact.sequence.slice(0, 90)}...${artifact.sequence.slice(-90)}`
          : artifact.sequence,
    };
  }

  // --- verify_cloning_construct ---

  async verifyCloningConstruct(params = {}) {
    const { CloningVerificationEngine } = this._getModules();
    const constructRef = params.constructId ? { constructId: params.constructId } : params.construct;
    if (!constructRef) {
      throw new Error('constructId (or construct sequence reference) is required.');
    }
    const resolved = await this._resolveRef(constructRef, 'construct', 'verify_cloning_construct');
    const artifact = params.constructId ? this.store.get(params.constructId) : null;

    const vector = params.vector ? await this._resolveRef(params.vector, 'vector', 'verify_cloning_construct') : null;
    const insert = params.insert ? await this._resolveRef(params.insert, 'insert', 'verify_cloning_construct') : null;

    const constructPayload = {
      sequence: resolved.sequence,
      length: resolved.sequence.length,
      topology: resolved.topology,
      features: resolved.features,
      ...(artifact?.metadata || {}),
    };

    let resolvedPrimerPairs = Array.isArray(params.primerPairs) ? params.primerPairs : null;
    if (!params.primers && !resolvedPrimerPairs && Array.isArray(artifact?.primers) && artifact.primers.length >= 2) {
      const pairs = [];
      for (let i = 0; i + 1 < artifact.primers.length; i += 2) {
        const a = artifact.primers[i];
        const b = artifact.primers[i + 1];
        if (a?.sequence && b?.sequence) {
          const isRevFirst = String(a.role || '').includes('reverse') && String(b.role || '').includes('forward');
          const forward = isRevFirst ? b : a;
          const reverse = isRevFirst ? a : b;
          const label = String(forward.name || '').replace(/_(?:clone_)?F$/i, '') || `pair_${pairs.length + 1}`;
          pairs.push({ label, forward, reverse });
        }
      }
      if (pairs.length > 0) resolvedPrimerPairs = pairs;
    }

    const report = CloningVerificationEngine.verify({
      construct: constructPayload,
      method: params.method || artifact?.operation || null,
      vector,
      insert,
      primers: params.primers || null,
      primerPairs: resolvedPrimerPairs,
      pcrResult: params.pcrResult || null,
      pcrResults: params.pcrResults || null,
      expectedTopology: params.expectedTopology || resolved.topology,
      expectedProtein: params.expectedProtein || null,
      fusionCdsStart: params.fusionCdsStart,
      fusionCdsEnd: params.fusionCdsEnd,
      fusionStrand: params.fusionStrand,
      enzymes: params.enzymes,
      diagnosticEnzymes: params.diagnosticEnzymes,
    });

    if (artifact) {
      this.store.updateVerification(artifact.constructId, report);
    }

    return {
      success: true,
      constructId: artifact?.constructId || null,
      ...report,
    };
  }

  // --- design_and_verify_cloning (Autonomous Closed-Loop Tool: Single-Insert, Multi-Part, or SDM) ---

  // A simulation exception is not evidence that verification ran. Keep
  // exception bodies and repair data out of the model-facing failure message.
  static failureFields(outcome) {
    if (outcome.success) return {};
    if (outcome.status === 'incomplete') {
      return {
        phase: 'verification',
        errorCode: 'VERIFICATION_INCOMPLETE',
        error: 'Required verification evidence is missing. This result is incomplete.',
      };
    }
    const diagnostics = outcome.verification?.diagnostics;
    const codes = (Array.isArray(diagnostics) ? diagnostics : [])
      .filter(
        item => item?.severity === 'fail' && typeof item.code === 'string' && /^[A-Z][A-Z0-9_]{0,79}$/.test(item.code)
      )
      .map(item => item.code)
      .slice(0, 8);
    // A retained artifact can predate the failed attempt. Prefer the explicit
    // phase, then the primary diagnostic, before using the legacy heuristic.
    const evidence =
      typeof module !== 'undefined' && module.exports ? require('./DesignTaskEvidence') : window.DesignTaskEvidence;
    const phase = ['planning', 'simulation', 'verification'].includes(outcome.phase)
      ? outcome.phase
      : evidence?.diagnosticPhase(codes[0]) ||
        (outcome.construct ? 'verification' : outcome.totalIterations === 0 ? 'planning' : 'simulation');
    return {
      phase,
      errorCode: codes[0] || `${phase.toUpperCase()}_FAILED`,
      error:
        `Failed during ${phase}. ${codes.join(', ') || 'No diagnostic code reported.'}` +
        (Number.isSafeInteger(outcome.totalIterations) ? ` Iterations performed: ${outcome.totalIterations}.` : ''),
    };
  }

  async designAndVerifyCloning(params = {}) {
    const { ClosedLoopRefiner, CloningProtocolGenerator, CloningStrategyPlanner } = this._getModules();
    const vectorRef =
      params.vector ||
      (params.vectorFilePath
        ? { filePath: params.vectorFilePath }
        : params.vectorChromosome
          ? { chromosome: params.vectorChromosome }
          : null);
    const vector = await this._resolveRef(vectorRef, 'vector', 'design_and_verify_cloning');

    const partCountHint = Array.isArray(params.parts) && params.parts.length >= 2 ? params.parts.length : 1;
    const preResolvedProtocols = await this._resolveProtocols(params, {
      method: params.method && params.method !== 'auto' ? params.method : null,
      partCount: partCountHint,
    });
    const prePinned = CloningStrategyPlanner.deriveProtocolStrategyConstraint(preResolvedProtocols, {
      hasSpacer: Boolean(params.spacerSequence),
      hasMutation: Boolean(params.mutationSpec || params.aaMutation),
    });

    // Mode 0: Closed-loop Oligo Annealing (CRISPR sgRNA / shRNA / short linker duplex cloning)
    if (
      params.method === 'oligo_annealing' ||
      params.spacerSequence ||
      ((!params.method || params.method === 'auto') &&
        prePinned?.method === 'oligo_annealing' &&
        (params.insertSequence || params.insert?.sequence))
    ) {
      const spacer = params.spacerSequence || params.insertSequence || params.insert?.sequence;
      if (!spacer) throw new Error('spacerSequence (or insertSequence) is required for oligo_annealing.');
      const defaultOligoEnzymes =
        params.enzymes ||
        (params.ggEnzyme
          ? [params.ggEnzyme]
          : prePinned?.ggEnzyme
            ? [prePinned.ggEnzyme]
            : prePinned?.enzymes?.length
              ? [prePinned.enzymes[0]]
              : ['BbsI']);
      const oligoRes = ClosedLoopRefiner.runOligoAnnealing({
        vector,
        spacerSequence: spacer,
        targetSequence: params.targetSequence || null,
        insertName: params.insertName || params.name || 'sgRNA_insert',
        enzymes: defaultOligoEnzymes,
        prependGForU6: Boolean(params.prependGForU6),
      });

      const oligoSelectionSource =
        params.method === 'oligo_annealing'
          ? 'explicit_method'
          : prePinned?.method === 'oligo_annealing'
            ? prePinned.source === 'turn_reference'
              ? 'user_protocol_reference'
              : 'protocol_pinned'
            : 'auto_ranked';
      let artifact = null;
      if (oligoRes.construct?.sequence) {
        const label = params.insertName || 'oligo';
        const rawPrimerEntries = [
          {
            role: 'top_oligo',
            name: `${label}_top`,
            sequence: oligoRes.primers.forward.sequence,
            fivePrimeTail: oligoRes.primers.forward.fivePrimeTail,
            tm: oligoRes.primers.forward.tm,
          },
          {
            role: 'bottom_oligo',
            name: `${label}_bottom`,
            sequence: oligoRes.primers.reverse.sequence,
            fivePrimeTail: oligoRes.primers.reverse.fivePrimeTail,
            tm: oligoRes.primers.reverse.tm,
          },
        ];
        const primerEntries = this._resolvePrimerEntryNames(rawPrimerEntries).primers;
        artifact = this.store.save({
          name: params.name || `${vector.name}_${label}_oligo`,
          sequence: oligoRes.construct.sequence,
          topology: oligoRes.construct.topology,
          operation: 'oligo_annealing',
          features: oligoRes.construct.features || [],
          primers: primerEntries,
          parentIds: vector.sourceId && this.store.get(vector.sourceId) ? [vector.sourceId] : [],
          summary: oligoRes.construct.summary || [],
          detail: oligoRes.construct.detail || [],
          warnings: oligoRes.construct.warnings || [],
          metadata: {
            insertInterval: oligoRes.construct.insertInterval || null,
            enzymes: oligoRes.enzymes,
            vectorName: vector.name,
            insertName: params.insertName,
            vectorLengthBp: vector.sequence.length,
            initialMethod: 'oligo_annealing',
            strategySelectionSource: oligoSelectionSource,
            pinnedProtocol: prePinned
              ? {
                  id: prePinned.protocol.id,
                  name: prePinned.protocol.name,
                  category: prePinned.protocol.category,
                  method: prePinned.method,
                  source: prePinned.source,
                }
              : null,
            protocolIds: preResolvedProtocols?.ids || null,
            sourceFiles: {
              vectorFilePath: vector.sourceFilePath || null,
              insertFilePath: null,
            },
          },
          verificationReport: oligoRes.verification,
          iterations: oligoRes.iterations,
        });
      }

      const protocol = artifact
        ? CloningProtocolGenerator.generate({
            construct: artifact,
            method: 'oligo_annealing',
            vectorLengthBp: vector.sequence.length,
            insertLengthBp: oligoRes.construct.insertInterval?.length,
            primers: artifact.primers,
            verificationReport: oligoRes.verification,
            enzymes: oligoRes.enzymes,
            protocols: preResolvedProtocols,
          })
        : null;

      return {
        success: oligoRes.success,
        ...CloningService.failureFields(oligoRes),
        status: oligoRes.status,
        constructId: artifact?.constructId || null,
        sha256: artifact?.sha256 || null,
        constructName: artifact?.name || null,
        constructLength: artifact?.length || null,
        constructTopology: artifact?.topology || null,
        method: 'oligo_annealing',
        strategySelectionSource: oligoSelectionSource,
        pinnedProtocol: artifact?.metadata?.pinnedProtocol || null,
        enzymes: oligoRes.enzymes,
        prependedG: oligoRes.prependedG,
        repaired: oligoRes.repaired,
        optimizationOutcome: oligoRes.optimizationOutcome,
        initialPenaltyScore: oligoRes.initialPenaltyScore,
        finalPenaltyScore: oligoRes.finalPenaltyScore,
        improvementDelta: oligoRes.improvementDelta,
        ...(oligoRes.discoveredSpacers ? { discoveredSpacers: oligoRes.discoveredSpacers } : {}),
        totalIterations: oligoRes.totalIterations,
        iterations: oligoRes.iterations,
        primers: oligoRes.primers,
        verification: oligoRes.verification,
        wetLabProtocol: protocol
          ? {
              recommendedTaC: protocol.recommendedTaC,
              oligoCount: protocol.oligoCount,
              stepCount: protocol.steps.length,
            }
          : null,
      };
    }

    // Mode A: Closed-loop Site-Directed Mutagenesis (SDM)
    if (
      params.method === 'mutagenesis' ||
      params.mutationSpec ||
      params.aaMutation ||
      (Array.isArray(params.mutations) && params.mutations.length > 0)
    ) {
      const mutationSpec = params.mutationSpec || {
        aaMutation: params.aaMutation,
        cdsStart: params.cdsStart,
        cdsEnd: params.cdsEnd,
        strand: params.strand,
        geneName: params.geneName,
        position: params.position,
        length: params.length,
        replacement: params.replacement,
      };
      const rawProtoSdmTm = preResolvedProtocols?.mutagenesis?.designConstraints?.primer?.targetTmC;
      const sdmTargetTm =
        params.targetTm !== null && params.targetTm !== undefined && params.targetTm !== '' && Number.isFinite(Number(params.targetTm))
          ? Number(params.targetTm)
          : rawProtoSdmTm !== null && rawProtoSdmTm !== undefined && rawProtoSdmTm !== '' && Number.isFinite(Number(rawProtoSdmTm))
            ? Number(rawProtoSdmTm)
            : null;
      const sdm = ClosedLoopRefiner.runMutagenesis({
        template: vector,
        mutationSpec,
        mutations: Array.isArray(params.mutations) ? params.mutations : null,
        multiSiteStrategy: params.multiSiteStrategy || 'auto',
        geneName: params.geneName || null,
        host: params.host || 'ecoli',
        primerStyle: params.primerStyle || null,
        targetTm: sdmTargetTm,
        maxIterations: params.maxIterations || 5,
        enableSilentScreeningSite: params.enableSilentScreeningSite !== false,
        protocols: preResolvedProtocols,
        signal: params.signal || params.__executionContext?.signal || null,
        onProgress: params.onProgress || params.__executionContext?.onProgress || null,
      });

      const sdmSelectionSource =
        params.method === 'mutagenesis'
          ? 'explicit_method'
          : prePinned?.method === 'mutagenesis'
            ? prePinned.source === 'turn_reference'
              ? 'user_protocol_reference'
              : 'protocol_pinned'
            : 'auto_ranked';
      let artifact = null;
      if (sdm.construct?.sequence) {
        const mutLabel = sdm.mutation?.aaMutation || `pos${sdm.mutation?.position || 1}`;
        let rawPrimerEntries = [];
        if (Array.isArray(sdm.partPrimers) && sdm.partPrimers.length > 0) {
          for (const pp of sdm.partPrimers) {
            if (pp.forward?.sequence) {
              rawPrimerEntries.push({
                role: 'forward',
                name: `${vector.name}_${pp.part}_F`,
                sequence: pp.forward.sequence,
                fivePrimeTail: pp.forward.fivePrimeTail || '',
                tm: pp.forward.tm,
              });
            }
            if (pp.reverse?.sequence) {
              rawPrimerEntries.push({
                role: 'reverse',
                name: `${vector.name}_${pp.part}_R`,
                sequence: pp.reverse.sequence,
                fivePrimeTail: pp.reverse.fivePrimeTail || '',
                tm: pp.reverse.tm,
              });
            }
          }
        } else if (sdm.primers) {
          rawPrimerEntries = [
            { role: 'forward', name: `${vector.name}_${mutLabel}_F`, sequence: sdm.primers.forward.sequence, fivePrimeTail: sdm.primers.forward.fivePrimeTail || '', tm: sdm.primers.forward.tm },
            { role: 'reverse', name: `${vector.name}_${mutLabel}_R`, sequence: sdm.primers.reverse.sequence, fivePrimeTail: sdm.primers.reverse.fivePrimeTail || '', tm: sdm.primers.reverse.tm },
          ];
        }
        const primerEntries = this._resolvePrimerEntryNames(rawPrimerEntries).primers;
        artifact = this.store.save({
          name: params.name || `${vector.name}_${mutLabel}`,
          sequence: sdm.construct.sequence,
          topology: sdm.construct.topology,
          operation: 'mutagenesis',
          features: sdm.construct.features || [],
          primers: primerEntries,
          parentIds: vector.sourceId && this.store.get(vector.sourceId) ? [vector.sourceId] : [],
          summary: sdm.construct.summary || [],
          metadata: {
            vectorLengthBp: vector.sequence.length,
            mutation: sdm.mutation,
            primerStyle: sdm.primerStyle,
            screeningSite: sdm.screeningSite || null,
            initialMethod: 'mutagenesis',
            strategySelectionSource: sdmSelectionSource,
            pinnedProtocol: prePinned
              ? {
                  id: prePinned.protocol.id,
                  name: prePinned.protocol.name,
                  category: prePinned.protocol.category,
                  method: prePinned.method,
                  source: prePinned.source,
                }
              : null,
            protocolIds: preResolvedProtocols?.ids || null,
            sourceFiles: {
              vectorFilePath: vector.sourceFilePath || null,
              insertFilePath: null,
            },
          },
          verificationReport: sdm.verification,
          iterations: sdm.iterations,
        });
      }

      return {
        success: sdm.success,
        ...CloningService.failureFields(sdm),
        status: sdm.status,
        constructId: artifact?.constructId || null,
        sha256: artifact?.sha256 || null,
        constructName: artifact?.name || null,
        constructLength: artifact?.length || null,
        constructTopology: artifact?.topology || null,
        method: 'mutagenesis',
        strategySelectionSource: sdmSelectionSource,
        pinnedProtocol: artifact?.metadata?.pinnedProtocol || null,
        mutation: sdm.mutation,
        ...(sdm.mutations ? { mutations: sdm.mutations } : {}),
        ...(sdm.multiSiteStrategy ? { multiSiteStrategy: sdm.multiSiteStrategy } : {}),
        ...(sdm.onePotFragmentCount ? { onePotFragmentCount: sdm.onePotFragmentCount, partPrimers: sdm.partPrimers } : {}),
        ...(sdm.mergedProximalClusters ? { mergedProximalClusters: sdm.mergedProximalClusters, reactionCount: sdm.reactionCount } : {}),
        primerStyle: sdm.primerStyle,
        screeningSite: sdm.screeningSite || null,
        exactMutantMatch: sdm.exactMutantMatch,
        repaired: sdm.repaired,
        optimizationOutcome: sdm.optimizationOutcome,
        initialPenaltyScore: sdm.initialPenaltyScore,
        finalPenaltyScore: sdm.finalPenaltyScore,
        improvementDelta: sdm.improvementDelta,
        totalIterations: sdm.totalIterations,
        iterations: sdm.iterations,
        primers: sdm.primers,
        verification: sdm.verification,
      };
    }

    // Mode B: Closed-loop Multi-Part Assembly (arbitrary 2+ parts into vector)
    if (Array.isArray(params.parts) && params.parts.length >= 2) {
      let sharedPcrTemplate = null;
      if (params.pcrTemplate) {
        try {
          sharedPcrTemplate = await this._resolveRef(params.pcrTemplate, 'pcrTemplate', 'design_and_verify_cloning');
        } catch {
          sharedPcrTemplate = null;
        }
      }
      const fullTemplateByPath = new Map();
      if (sharedPcrTemplate?.sourceFilePath) {
        fullTemplateByPath.set(sharedPcrTemplate.sourceFilePath, sharedPcrTemplate);
      }
      const resolvedParts = await Promise.all(
        params.parts.map(async (part, idx) => {
          const resolved = await this._resolveRef(part, `part ${idx + 1}`, 'design_and_verify_cloning');
          let partTemplate = null;
          if (resolved.sourceFilePath) {
            try {
              let full = fullTemplateByPath.get(resolved.sourceFilePath);
              if (!full) {
                full = await this._resolveRef(
                  { filePath: resolved.sourceFilePath },
                  `part ${idx + 1} template`,
                  'design_and_verify_cloning'
                );
                if (full?.sequence) fullTemplateByPath.set(resolved.sourceFilePath, full);
              }
              if (full?.sequence && full.sequence.length > resolved.sequence.length) {
                partTemplate = full;
              }
            } catch {
              partTemplate = null;
            }
          }
          if (!partTemplate && sharedPcrTemplate?.sequence && sharedPcrTemplate.sequence.length > resolved.sequence.length) {
            partTemplate = sharedPcrTemplate;
          }
          return {
            name: (typeof part === 'object' && part?.name) || resolved.name || `part_${idx + 1}`,
            sequence: resolved.sequence,
            features: resolved.features,
            sourceType: resolved.sourceType || null,
            sourceFilePath: resolved.sourceFilePath || null,
            pcrTemplate: partTemplate,
          };
        })
      );
      const multiOptions = {
        vector,
        parts: resolvedParts,
        method: params.method || 'auto',
        vectorPreparation: params.vectorPreparation || 'auto',
        ggEnzyme: params.ggEnzyme || null,
        insertionPosition: params.insertionPosition,
        overlapLength: params.overlapLength,
        allowDomestication: params.allowDomestication !== false,
        allowStrategyFallback: params.allowStrategyFallback !== false,
        host: params.host || 'ecoli',
        maxIterations: params.maxIterations || 6,
        targetTm: params.targetTm,
        minPrimerLength: params.minPrimerLength,
        maxPrimerLength: params.maxPrimerLength,
        protocols: preResolvedProtocols,
        signal: params.signal || params.__executionContext?.signal || null,
        onProgress: params.onProgress || params.__executionContext?.onProgress || null,
      };
      const multi = params.multiStrategyRanking === true
        ? ClosedLoopRefiner.runMultiPartPareto(multiOptions)
        : ClosedLoopRefiner.runMultiPart(multiOptions);

      const finalMultiProtocols = multi.strategyEscalated
        ? await this._resolveProtocols(
            { ...params, assemblyProtocolId: null, protocolIds: null, referencedProtocolIds: null },
            { method: multi.method, partCount: multi.partCount }
          )
        : preResolvedProtocols;

      let artifact = null;
      if (multi.construct?.sequence) {
        const primerEntries = [];
        if (multi.vectorPrimers?.forward?.sequence) {
          primerEntries.push({
            role: 'vector_forward',
            name: `${vector.name}_vec_F`,
            sequence: multi.vectorPrimers.forward.sequence,
            fivePrimeTail: multi.vectorPrimers.forward.fivePrimeTail || '',
            tm: multi.vectorPrimers.forward.tm,
            gcContent: multi.vectorPrimers.forward.gcContent,
            purpose: 'Vector Linearization PCR (Forward)',
          });
        }
        if (multi.vectorPrimers?.reverse?.sequence) {
          primerEntries.push({
            role: 'vector_reverse',
            name: `${vector.name}_vec_R`,
            sequence: multi.vectorPrimers.reverse.sequence,
            fivePrimeTail: multi.vectorPrimers.reverse.fivePrimeTail || '',
            tm: multi.vectorPrimers.reverse.tm,
            gcContent: multi.vectorPrimers.reverse.gcContent,
            purpose: 'Vector Linearization PCR (Reverse)',
          });
        }
        for (const pp of multi.partPrimers || []) {
          if (pp.forward?.sequence) {
            primerEntries.push({
              role: 'forward',
              name: `${pp.part}_F`,
              sequence: pp.forward.sequence,
              fivePrimeTail: pp.forward.fivePrimeTail || '',
              tm: pp.forward.tm,
              gcContent: pp.forward.gcContent,
            });
          }
          if (pp.reverse?.sequence) {
            primerEntries.push({
              role: 'reverse',
              name: `${pp.part}_R`,
              sequence: pp.reverse.sequence,
              fivePrimeTail: pp.reverse.fivePrimeTail || '',
              tm: pp.reverse.tm,
              gcContent: pp.reverse.gcContent,
            });
          }
        }
        const resolvedMultiPrimers = this._resolvePrimerEntryNames(primerEntries).primers;
        const partRecords = resolvedParts.map((p, idx) => ({
          name: p.name,
          lengthBp: p.sequence.length,
          ampliconLengthBp: multi.partPcrResults?.[idx]?.pcrResult?.sequence?.length || null,
        }));
        artifact = this.store.save({
          name: params.name || `${vector.name}_${resolvedParts.length}part_${multi.method}`,
          sequence: multi.construct.sequence,
          topology: multi.construct.topology,
          operation: multi.method,
          features: multi.construct.features || [],
          primers: resolvedMultiPrimers,
          parentIds: vector.sourceId && this.store.get(vector.sourceId) ? [vector.sourceId] : [],
          summary: multi.construct.summary || [],
          detail: multi.construct.detail || [],
          warnings: multi.construct.warnings || [],
          metadata: {
            vectorName: vector.name,
            vectorLengthBp: vector.sequence.length,
            vectorPreparation: multi.vectorPreparation || 'linearized',
            linearizationMode: multi.linearizationMode || null,
            linearizationEnzyme: multi.linearizationEnzyme || null,
            vectorAmpliconLengthBp: multi.vectorPcr?.length || null,
            partCount: multi.partCount,
            partLengthsBp: resolvedParts.map(p => p.sequence.length),
            junctionOverlapLengths: multi.junctionOverlapLengths || null,
            unifiedTaC: multi.unifiedTaC ?? null,
            taSpreadC: multi.taSpreadC ?? null,
            ...(Array.isArray(multi.candidateComparison) ? { candidateComparison: multi.candidateComparison } : {}),
            ...(multi.protocolCompatibilityWarnings ? { protocolCompatibilityWarnings: multi.protocolCompatibilityWarnings } : {}),
            parts: partRecords,
            junctions: multi.construct.junctions,
            overhangs: multi.construct.overhangs,
            fidelityScore: multi.construct.fidelityScore,
            residualSiteCount: multi.construct.residualSiteCount,
            internalSites: multi.construct.internalSites,
            palindromicOverhangs: multi.construct.palindromicOverhangs,
            duplicateOverhangs: multi.construct.duplicateOverhangs,
            enzyme: multi.construct.enzyme,
            enzymes: multi.method === 'golden_gate' ? [multi.ggEnzyme || params.ggEnzyme || 'BsaI'] : [],
            initialMethod: multi.initialMethod,
            strategyEscalated: multi.strategyEscalated,
            escalationReason: multi.escalationReason,
            strategySelectionSource: multi.strategySelectionSource,
            pinnedProtocol: multi.pinnedProtocol,
            verificationPrimers: multi.verificationPrimers || null,
            domestication: multi.domestication || [],
            protocolIds: finalMultiProtocols?.ids || null,
            sourceFiles: {
              vectorFilePath: vector.sourceFilePath || null,
              insertFilePath: resolvedParts.find(p => p.sourceFilePath)?.sourceFilePath || null,
            },
          },
          verificationReport: multi.verification,
          iterations: multi.iterations,
        });
      }

      return {
        success: multi.success,
        ...CloningService.failureFields(multi),
        status: multi.status,
        constructId: artifact?.constructId || null,
        sha256: artifact?.sha256 || null,
        constructName: artifact?.name || null,
        constructLength: artifact?.length || null,
        constructTopology: artifact?.topology || null,
        method: multi.method,
        initialMethod: multi.initialMethod,
        strategySelectionSource: multi.strategySelectionSource,
        pinnedProtocol: multi.pinnedProtocol,
        partCount: multi.partCount,
        partLengthsBp: multi.partLengthsBp || resolvedParts.map(p => p.sequence.length),
        vectorPreparation: multi.vectorPreparation || 'linearized',
        vectorPrimers: multi.vectorPrimers
          ? {
              forward: {
                sequence: multi.vectorPrimers.forward.sequence,
                fivePrimeTail: multi.vectorPrimers.forward.fivePrimeTail,
                annealingSequence: multi.vectorPrimers.forward.annealingSequence,
                length: multi.vectorPrimers.forward.length,
                tm: multi.vectorPrimers.forward.tm,
                gcContent: multi.vectorPrimers.forward.gcContent,
              },
              reverse: {
                sequence: multi.vectorPrimers.reverse.sequence,
                fivePrimeTail: multi.vectorPrimers.reverse.fivePrimeTail,
                annealingSequence: multi.vectorPrimers.reverse.annealingSequence,
                length: multi.vectorPrimers.reverse.length,
                tm: multi.vectorPrimers.reverse.tm,
                gcContent: multi.vectorPrimers.reverse.gcContent,
              },
              tmDifference: multi.vectorPrimers.tmDifference,
              recommendedTa: multi.vectorPrimers.recommendedTa,
            }
          : null,
        vectorPcr: multi.vectorPcr || null,
        repaired: multi.repaired,
        optimizationOutcome: multi.optimizationOutcome,
        initialPenaltyScore: multi.initialPenaltyScore,
        finalPenaltyScore: multi.finalPenaltyScore,
        improvementDelta: multi.improvementDelta,
        junctionOverlapLengths: multi.junctionOverlapLengths || null,
        linearizationMode: multi.linearizationMode || null,
        linearizationEnzyme: multi.linearizationEnzyme || null,
        unifiedTaC: multi.unifiedTaC ?? null,
        taSpreadC: multi.taSpreadC ?? null,
        ...(Array.isArray(multi.candidateComparison) ? { candidateComparison: multi.candidateComparison } : {}),
        ...(multi.protocolCompatibilityWarnings ? { protocolCompatibilityWarnings: multi.protocolCompatibilityWarnings } : {}),
        verificationPrimers: multi.verificationPrimers || null,
        strategyEscalated: multi.strategyEscalated,
        escalationReason: multi.escalationReason,
        totalIterations: multi.totalIterations,
        iterations: multi.iterations,
        partPrimers: multi.partPrimers,
        domestication: multi.domestication,
        verification: multi.verification,
      };
    }

    // Mode C: Standard Single-Insert Closed-Loop Cloning (also handles single-element parts[])
    const insertRef =
      params.insert ||
      (Array.isArray(params.parts) && params.parts.length === 1 ? params.parts[0] : null) ||
      (params.insertFilePath && Array.isArray(params.insertGeneNames) && params.insertGeneNames.length
        ? { filePath: params.insertFilePath, geneNames: params.insertGeneNames }
        : params.insertFilePath && params.insertGeneName
          ? { filePath: params.insertFilePath, geneName: params.insertGeneName }
          : params.insertFilePath
            ? { filePath: params.insertFilePath }
            : Array.isArray(params.insertGeneNames) && params.insertGeneNames.length
              ? { geneNames: params.insertGeneNames, chromosome: params.insertChromosome }
              : params.insertGeneName
                ? { geneName: params.insertGeneName, chromosome: params.insertChromosome }
                : params.insertSequence
                  ? { sequence: params.insertSequence, name: params.insertName || 'insert' }
                  : null);

    if (!insertRef) {
      throw new Error(
        'insert (or insertGeneName / insertGeneNames / insertSequence / insertFilePath), parts[], or mutationSpec is required.'
      );
    }

    const insert = await this._resolveRef(insertRef, 'insert', 'design_and_verify_cloning');
    // Automatically bind the full source genome/plasmid as pcrTemplate for Gate 2
    // off-target verification whenever the insert was sliced from a larger record.
    let pcrTemplate = params.pcrTemplate
      ? await this._resolveRef(params.pcrTemplate, 'pcrTemplate', 'design_and_verify_cloning')
      : null;
    if (!pcrTemplate && insert.sourceFilePath) {
      try {
        const fullSource = await this._resolveRef(
          { filePath: insert.sourceFilePath },
          'full insert source template',
          'design_and_verify_cloning'
        );
        if (fullSource?.sequence && fullSource.sequence.length > insert.sequence.length) {
          pcrTemplate = fullSource;
        }
      } catch {
        pcrTemplate = null;
      }
    }
    if (!pcrTemplate) {
      const chr = params.insertChromosome || insert.chromosome || null;
      if (chr && this.app?.currentSequence?.[chr] && this.app.currentSequence[chr].length > insert.sequence.length) {
        pcrTemplate = {
          name: chr,
          sequence: this.app.currentSequence[chr],
          topology: 'linear',
          features: this.app?.currentAnnotations?.[chr] || [],
        };
      }
    }
    const resolvedProtocols = preResolvedProtocols;

    const runOptions = {
      vector,
      insert,
      pcrTemplate,
      method: params.method || 'auto',
      vectorPreparation: params.vectorPreparation || 'auto',
      enzymes: params.enzymes,
      ggEnzyme: params.ggEnzyme,
      ggOverhangs: params.ggOverhangs,
      insertionPosition: params.insertionPosition,
      overlapLength: params.overlapLength,
      goal: params.goal || 'expression',
      expectedProtein: params.expectedProtein || null,
      fusionLeadingSeq: params.fusionLeadingSeq || '',
      fusionTrailingSeq: params.fusionTrailingSeq || '',
      stripStopCodon: Boolean(params.stripStopCodon),
      allowDomestication: params.allowDomestication !== false,
      allowStrategyFallback: params.allowStrategyFallback !== false,
      host: params.host || 'ecoli',
      maxIterations: params.maxIterations || 6,
      targetTm: params.targetTm,
      minPrimerLength: params.minPrimerLength,
      maxPrimerLength: params.maxPrimerLength,
      protocols: resolvedProtocols,
      signal: params.signal || params.__executionContext?.signal || null,
      onProgress: params.onProgress || params.__executionContext?.onProgress || null,
    };
    const loopResult = params.multiStrategyRanking === true
      ? ClosedLoopRefiner.runMultiStrategyPareto(runOptions)
      : ClosedLoopRefiner.run(runOptions);

    // Ensure stored assembly protocol matches the final method if strategy escalated or auto-switched
    let finalProtocols = resolvedProtocols;
    if (finalProtocols) {
      const asmMethods = (finalProtocols.assembly?.compatibility?.cloningMethods || []).map(m => String(m).toLowerCase());
      const finalOp = String(loopResult.method || '').toLowerCase();
      const asmCompatible = !asmMethods.length || asmMethods.includes(finalOp);
      if (loopResult.strategyEscalated || (!finalProtocols.explicitSlots?.assembly && !asmCompatible)) {
        finalProtocols =
          (await this._resolveProtocols(
            {
              protocolPreset: params.protocolPreset,
              pcrProtocolId: finalProtocols.ids?.pcr,
              digestProtocolId: finalProtocols.ids?.digest,
              mutagenesisProtocolId: finalProtocols.ids?.mutagenesis,
              crisprProtocolId: finalProtocols.ids?.crispr,
              transformationProtocolId: finalProtocols.ids?.transformation,
            },
            { method: loopResult.method, partCount: 1 }
          )) || finalProtocols;
      }
    }

    let artifact = null;
    if (loopResult.construct?.sequence) {
      const parentIds = [vector.sourceId, insert.sourceId].filter(id => id && this.store.get(id));
      const primerEntries = [];
      if (loopResult.vectorPrimers?.forward?.sequence) {
        primerEntries.push({
          role: 'vector_forward',
          name: `${vector.name}_vec_F`,
          sequence: loopResult.vectorPrimers.forward.sequence,
          fivePrimeTail: loopResult.vectorPrimers.forward.fivePrimeTail || '',
          tm: loopResult.vectorPrimers.forward.tm,
          gcContent: loopResult.vectorPrimers.forward.gcContent,
          purpose: 'Vector Linearization PCR (Forward)',
        });
      }
      if (loopResult.vectorPrimers?.reverse?.sequence) {
        primerEntries.push({
          role: 'vector_reverse',
          name: `${vector.name}_vec_R`,
          sequence: loopResult.vectorPrimers.reverse.sequence,
          fivePrimeTail: loopResult.vectorPrimers.reverse.fivePrimeTail || '',
          tm: loopResult.vectorPrimers.reverse.tm,
          gcContent: loopResult.vectorPrimers.reverse.gcContent,
          purpose: 'Vector Linearization PCR (Reverse)',
        });
      }
      if (loopResult.primers?.forward) {
        primerEntries.push({
          role: 'forward',
          name: `${insert.name}_clone_F`,
          sequence: loopResult.primers.forward.sequence,
          fivePrimeTail: loopResult.primers.forward.fivePrimeTail || '',
          tm: loopResult.primers.forward.tm,
          gcContent: loopResult.primers.forward.gcContent,
        });
      }
      if (loopResult.primers?.reverse) {
        primerEntries.push({
          role: 'reverse',
          name: `${insert.name}_clone_R`,
          sequence: loopResult.primers.reverse.sequence,
          fivePrimeTail: loopResult.primers.reverse.fivePrimeTail || '',
          tm: loopResult.primers.reverse.tm,
          gcContent: loopResult.primers.reverse.gcContent,
        });
      }
      const resolvedSinglePrimers = this._resolvePrimerEntryNames(primerEntries).primers;
      if (loopResult.verificationPrimers) {
        this._resolveVerificationPrimerNames(loopResult.verificationPrimers);
      }

      artifact = this.store.save({
        name: params.name || `${vector.name}_${insert.name}_${loopResult.method}`,
        sequence: loopResult.construct.sequence,
        topology: loopResult.construct.topology,
        operation: loopResult.method,
        features: loopResult.construct.features || [],
        primers: resolvedSinglePrimers,
        parentIds,
        summary: loopResult.construct.summary || [],
        detail: loopResult.construct.detail || [],
        warnings: loopResult.construct.warnings || [],
        metadata: {
          insertInterval:
            loopResult.construct.insertInterval || loopResult.verificationPrimers?.insertInterval || null,
          vectorName: vector.name,
          insertName: insert.name,
          vectorLengthBp: vector.sequence.length,
          vectorPreparation: loopResult.vectorPreparation || 'linearized',
          linearizationMode: loopResult.linearizationMode || null,
          linearizationEnzyme: loopResult.linearizationEnzyme || null,
          vectorAmpliconLengthBp: loopResult.vectorPcr?.length || null,
          partCount: 1,
          insertLengthBp: insert.sequence.length,
          ampliconLengthBp: loopResult.pcrAmplicon?.length || insert.sequence.length,
          junctions: loopResult.construct.junctions,
          overhangs: loopResult.construct.overhangs,
          fidelityScore: loopResult.construct.fidelityScore,
          residualSiteCount: loopResult.construct.residualSiteCount,
          ligationKind: loopResult.construct.ligationKind,
          nonDirectional: loopResult.construct.nonDirectional,
          vectorSelfLigationRisk: loopResult.construct.vectorSelfLigationRisk,
          internalSites: loopResult.construct.internalSites,
          palindromicOverhangs: loopResult.construct.palindromicOverhangs,
          duplicateOverhangs: loopResult.construct.duplicateOverhangs,
          enzyme: loopResult.construct.enzyme,
          enzymes:
            loopResult.enzymes?.length
              ? loopResult.enzymes
              : params.enzymes || (params.ggEnzyme ? [params.ggEnzyme] : []),
          initialMethod: loopResult.initialMethod,
          strategyEscalated: loopResult.strategyEscalated,
          escalationReason: loopResult.escalationReason,
          strategySelectionSource: loopResult.strategySelectionSource,
          pinnedProtocol: loopResult.pinnedProtocol,
          domestication: loopResult.domestication || [],
          ...(Array.isArray(loopResult.candidateComparison) ? { candidateComparison: loopResult.candidateComparison } : {}),
          ...(loopResult.vectorFusionContext ? { vectorFusionContext: loopResult.vectorFusionContext } : {}),
          verificationPrimers: loopResult.verificationPrimers || null,
          protocolIds: finalProtocols?.ids || null,
          sourceFiles: {
            vectorFilePath: vector.sourceFilePath || null,
            insertFilePath: insert.sourceFilePath || pcrTemplate?.sourceFilePath || null,
          },
        },
        verificationReport: loopResult.verification,
        iterations: loopResult.iterations,
      });
    }

    return {
      success: loopResult.success,
      ...CloningService.failureFields(loopResult),
      status: loopResult.status,
      constructId: artifact?.constructId || null,
      sha256: artifact?.sha256 || null,
      constructName: artifact?.name || null,
      constructLength: artifact?.length || null,
      constructTopology: artifact?.topology || null,
      method: loopResult.method,
      initialMethod: loopResult.initialMethod,
      strategySelectionSource: loopResult.strategySelectionSource,
      pinnedProtocol: loopResult.pinnedProtocol,
      vectorPreparation: loopResult.vectorPreparation || 'linearized',
      linearizationMode: loopResult.linearizationMode || null,
      linearizationEnzyme: loopResult.linearizationEnzyme || null,
      ...(loopResult.autoFusionTagDetected ? { autoFusionTagDetected: loopResult.autoFusionTagDetected } : {}),
      vectorPrimers: loopResult.vectorPrimers
        ? {
            forward: {
              sequence: loopResult.vectorPrimers.forward.sequence,
              fivePrimeTail: loopResult.vectorPrimers.forward.fivePrimeTail,
              annealingSequence: loopResult.vectorPrimers.forward.annealingSequence,
              length: loopResult.vectorPrimers.forward.length,
              tm: loopResult.vectorPrimers.forward.tm,
              gcContent: loopResult.vectorPrimers.forward.gcContent,
            },
            reverse: {
              sequence: loopResult.vectorPrimers.reverse.sequence,
              fivePrimeTail: loopResult.vectorPrimers.reverse.fivePrimeTail,
              annealingSequence: loopResult.vectorPrimers.reverse.annealingSequence,
              length: loopResult.vectorPrimers.reverse.length,
              tm: loopResult.vectorPrimers.reverse.tm,
              gcContent: loopResult.vectorPrimers.reverse.gcContent,
            },
            tmDifference: loopResult.vectorPrimers.tmDifference,
            recommendedTa: loopResult.vectorPrimers.recommendedTa,
          }
        : null,
      vectorPcr: loopResult.vectorPcr || null,
      repaired: loopResult.repaired,
      optimizationOutcome: loopResult.optimizationOutcome,
      initialPenaltyScore: loopResult.initialPenaltyScore,
      finalPenaltyScore: loopResult.finalPenaltyScore,
      improvementDelta: loopResult.improvementDelta,
      ...(Array.isArray(loopResult.candidateComparison) ? { candidateComparison: loopResult.candidateComparison } : {}),
      strategyEscalated: loopResult.strategyEscalated,
      escalationReason: loopResult.escalationReason,
      totalIterations: loopResult.totalIterations,
      iterations: loopResult.iterations,
      primers: loopResult.primers
        ? {
            forward: {
              sequence: loopResult.primers.forward.sequence,
              fivePrimeTail: loopResult.primers.forward.fivePrimeTail,
              annealingSequence: loopResult.primers.forward.annealingSequence,
              length: loopResult.primers.forward.length,
              tm: loopResult.primers.forward.tm,
              gcContent: loopResult.primers.forward.gcContent,
            },
            reverse: {
              sequence: loopResult.primers.reverse.sequence,
              fivePrimeTail: loopResult.primers.reverse.fivePrimeTail,
              annealingSequence: loopResult.primers.reverse.annealingSequence,
              length: loopResult.primers.reverse.length,
              tm: loopResult.primers.reverse.tm,
              gcContent: loopResult.primers.reverse.gcContent,
            },
            tmDifference: loopResult.primers.tmDifference,
            recommendedTa: loopResult.primers.recommendedTa,
            heteroDimer: loopResult.primers.heteroDimer
              ? {
                  deltaG: loopResult.primers.heteroDimer.deltaG,
                  length: loopResult.primers.heteroDimer.length,
                  involves3Prime: Boolean(loopResult.primers.heteroDimer.involves3Prime),
                  flagged: Boolean(loopResult.primers.heteroDimer.flagged),
                }
              : null,
          }
        : null,
      verificationPrimers: loopResult.verificationPrimers || null,
      pcrAmplicon: loopResult.pcrAmplicon
        ? {
            length: loopResult.pcrAmplicon.length,
            ampliconCount: loopResult.pcrAmplicon.ampliconCount,
            offTargetAmplicons: loopResult.pcrAmplicon.offTargetAmplicons,
            thermodynamics: loopResult.pcrAmplicon.thermodynamics
              ? {
                  forwardAnnealTm: loopResult.pcrAmplicon.thermodynamics.forwardAnnealTm,
                  reverseAnnealTm: loopResult.pcrAmplicon.thermodynamics.reverseAnnealTm,
                  tmDifference: loopResult.pcrAmplicon.thermodynamics.tmDifference,
                  recommendedTa: loopResult.pcrAmplicon.thermodynamics.recommendedTa,
                  forwardHairpinDeltaG: loopResult.pcrAmplicon.thermodynamics.forwardHairpin?.deltaG ?? null,
                  reverseHairpinDeltaG: loopResult.pcrAmplicon.thermodynamics.reverseHairpin?.deltaG ?? null,
                  heteroDimerDeltaG: loopResult.pcrAmplicon.thermodynamics.heteroDimer?.deltaG ?? null,
                }
              : null,
          }
        : null,
      domestication: loopResult.domestication,
      verification: loopResult.verification,
    };
  }

  // --- design_verification_primers ---

  async designVerificationPrimers(params = {}) {
    const { CloningStrategyPlanner } = this._getModules();
    const constructFilePath = params.filePath || params.constructFilePath;
    const constructRef = params.constructId
      ? { constructId: params.constructId }
      : params.construct || (constructFilePath ? { filePath: constructFilePath } : null);
    const resolved = await this._resolveRef(constructRef, 'construct', 'design_verification_primers');
    const artifact = params.constructId ? this.store.get(params.constructId) : null;
    const emptyVectorRef =
      params.emptyVector || (params.emptyVectorFilePath ? { filePath: params.emptyVectorFilePath } : null);
    const emptyVector = emptyVectorRef
      ? await this._resolveRef(emptyVectorRef, 'emptyVector', 'design_verification_primers')
      : null;

    const insertStart = params.insertStart ?? artifact?.metadata?.insertInterval?.start ?? 1;
    const insertEnd =
      params.insertEnd ??
      artifact?.metadata?.insertInterval?.end ??
      Math.min(resolved.sequence.length, insertStart + 600);

    const designed = CloningStrategyPlanner.designVerificationPrimers(resolved.sequence, {
      insertStart,
      insertEnd,
      topology: params.topology || resolved.topology,
      emptyVectorSeq: emptyVector?.sequence || null,
      targetTm: params.targetTm || 60.0,
      readLength: params.readLength || 600,
    });
    const resolvedVerification = this._resolveVerificationPrimerNames(designed);

    return {
      constructId: artifact?.constructId || null,
      ...resolvedVerification.verificationPrimers,
      ...(resolvedVerification.hasConflicts ? { primerNameConflicts: resolvedVerification.conflicts } : {}),
    };
  }

  // --- export_cloning_protocol ---

  async _persistCloningReportFiles(record, { markdownForFile, processSvg, gelSvg, csvOligoSheet } = {}) {
    if (typeof window === 'undefined' || !window.electronAPI) {
      return { reportFilePath: null, processSvgFilePath: null, gelSvgFilePath: null, oligoCsvFilePath: null };
    }
    const safeBase =
      String(record?.name || record?.constructId || 'construct')
        .replace(/[^a-zA-Z0-9._-]+/g, '_')
        .replace(/^_+|_+$/g, '') || 'construct';
    const versioned = window.electronAPI.writeNewFile;
    const write = versioned || window.electronAPI.writeFile;
    const outputBase = versioned ? window.ProjectArtifacts.versionedBase(safeBase, record.constructId) : safeBase;
    const reportSuffix = record?.operation === 'pcr' ? '_pcr_report.md' : '_cloning_report.md';
    const reportFileName = `${outputBase}${reportSuffix}`;
    const processFileName = `${outputBase}_process.svg`;
    const gelFileName = `${outputBase}_gel.svg`;
    const csvFileName = `${outputBase}_oligos.csv`;

    const refPath =
      record?.metadata?.sourceFiles?.vectorFilePath || record?.metadata?.sourceFiles?.insertFilePath || null;

    let reportFilePath = null;
    let processSvgFilePath = null;
    let gelSvgFilePath = null;
    let oligoCsvFilePath = null;

    const cancelledSave = () => ({ reportFilePath, processSvgFilePath, gelSvgFilePath, oligoCsvFilePath, cancelled: true });
    if (refPath && typeof write === 'function') {
      const normalized = String(refPath).replace(/\\/g, '/');
      const lastSlash = normalized.lastIndexOf('/');
      if (lastSlash > 0) {
        const dir = normalized.slice(0, lastSlash);
        const targetDirs = [];
        if (/\/(?:genomes|plasmids|amplicons)$/i.test(dir)) {
          targetDirs.push(`${dir.replace(/\/(?:genomes|plasmids|amplicons)$/i, '')}/reports`);
        }
        targetDirs.push(dir);

        for (const targetDir of targetDirs) {
          try {
            processSvgFilePath = gelSvgFilePath = null;
            // Keep each figure embedded unless its own companion file was saved.
            const saveFigure = async (name, svg) => {
              if (!svg) return {};
              const filePath = `${targetDir}/${name}`;
              try {
                const result = await write(filePath, svg);
                if (result?.canceled || result?.cancelled) return { cancelled: true };
                return result?.success ? { path: result.filePath || filePath } : {};
              } catch {
                return {};
              }
            };
            const processFile = await saveFigure(processFileName, processSvg);
            if (processFile.cancelled) return cancelledSave();
            processSvgFilePath = processFile.path || null;
            const gelFile = await saveFigure(gelFileName, gelSvg);
            if (gelFile.cancelled) return cancelledSave();
            gelSvgFilePath = gelFile.path || null;
            const mdText = markdownForFile?.(
              gelSvgFilePath ? `./${gelFileName}` : null,
              processSvgFilePath ? `./${processFileName}` : null
            );
            if (mdText) {
              const mdRes = await write(`${targetDir}/${reportFileName}`, mdText);
              if (mdRes?.canceled || mdRes?.cancelled) return cancelledSave();
              if (mdRes?.success) {
                reportFilePath = mdRes.filePath || `${targetDir}/${reportFileName}`;
              }
            }
            if (csvOligoSheet && reportFilePath) {
              const csvRes = await write(`${targetDir}/${csvFileName}`, csvOligoSheet);
              if (csvRes?.canceled || csvRes?.cancelled) return cancelledSave();
              if (csvRes?.success) {
                oligoCsvFilePath = csvRes.filePath || `${targetDir}/${csvFileName}`;
              }
            }
            if (reportFilePath) break;
          } catch {
            if (reportFilePath) break; // A missing companion file must not double-write the report.
            // Try next candidate directory
          }
        }
      }
    }

    if (!reportFilePath) processSvgFilePath = gelSvgFilePath = null;
    let temporary = false;
    if (!reportFilePath && typeof window.electronAPI.createTempFile === 'function') {
      try {
        const mdText = markdownForFile ? markdownForFile(null) : '';
        if (mdText) {
          const temp = await window.electronAPI.createTempFile(reportFileName, mdText);
          if (temp?.canceled || temp?.cancelled) return cancelledSave();
          if (temp?.success && temp.filePath) {
            temporary = true;
            reportFilePath = temp.filePath;
          }
        }
      } catch {
        // Non-fatal: caller still gets in-memory markdown and can open inline content
      }
    }

    return { reportFilePath, processSvgFilePath, gelSvgFilePath, oligoCsvFilePath, temporary };
  }

  async exportCloningProtocol(params = {}) {
    const { CloningProtocolGenerator } = this._getModules();
    if (!params.constructId) {
      throw new Error('constructId is required to export a wet-lab cloning protocol.');
    }
    const record = this.store.get(params.constructId);
    if (!record) {
      return { success: false, error: `Construct "${params.constructId}" not found.` };
    }
    const includeGelFigure = params.includeGelFigure !== false;
    const effMethod = params.method || record.operation;
    const insertPrimerCount = Array.isArray(record.primers)
      ? record.primers.filter(p => !String(p?.role || '').startsWith('vector_')).length
      : 0;
    const effPartCount =
      Number(params.partCount) || record.metadata?.partCount || Math.max(1, Math.floor((insertPrimerCount || 2) / 2));
    const storedProtoIds = record.metadata?.protocolIds || {};
    const hasStoredProtoIds = Object.keys(storedProtoIds).length > 0;
    const resolvedProtocols = await this._resolveProtocols(
      {
        ...params,
        protocolPreset: params.protocolPreset || (hasStoredProtoIds ? storedProtoIds : null),
      },
      { method: effMethod, partCount: effPartCount }
    );
    const baseOptions = {
      construct: record,
      method: effMethod,
      vectorLengthBp: params.vectorLengthBp || record.metadata?.vectorLengthBp || null,
      insertLengthBp:
        params.insertLengthBp || record.metadata?.insertLengthBp || record.metadata?.insertInterval?.length || null,
      ampliconLengthBp: params.ampliconLengthBp || record.metadata?.ampliconLengthBp || null,
      parts: Array.isArray(params.parts) ? params.parts : record.metadata?.parts || null,
      partLengthsBp: Array.isArray(params.partLengthsBp) ? params.partLengthsBp : record.metadata?.partLengthsBp || null,
      vectorPreparation: params.vectorPreparation || record.metadata?.vectorPreparation || null,
      vectorAmpliconLengthBp: params.vectorAmpliconLengthBp || record.metadata?.vectorAmpliconLengthBp || null,
      primers: record.primers || [],
      verificationPrimers: record.metadata?.verificationPrimers || null,
      verificationReport: record.verificationReport || null,
      enzymes: params.enzymes || record.metadata?.enzymes || [],
      mutation: record.metadata?.mutation || null,
      vectorMassNg: Number(params.vectorMassNg) || 50,
      partCount: effPartCount,
      includeGelFigure,
      gelLanes: Array.isArray(params.gelLanes) ? params.gelLanes : null,
      reportTitle: params.reportTitle || null,
      protocols: resolvedProtocols,
    };
    const protocol = CloningProtocolGenerator.generate(baseOptions);

    const format = String(params.format || 'all').toLowerCase();
    if (format === 'csv') {
      return {
        success: true,
        constructId: record.constructId,
        constructName: record.name,
        verificationStatus: protocol.verificationStatus,
        reportEvidence: protocol.reportEvidence,
        delivery: { report: 'not_requested', viewer: 'not_requested', csv: 'inline' },
        oligoCount: protocol.oligoCount,
        csvOligoSheet: protocol.csvOligoSheet,
      };
    }

    const shouldSave = params.saveToFile !== false;
    const shouldOpenInTab = params.openInTab !== false;
    let reportFilePath = null;
    let processSvgFilePath = null;
    let gelSvgFilePath = null;
    let oligoCsvFilePath = null;
    let openedInTab = false;
    let viewerResult = null;
    let saveCancelled = false;
    let temporary = false;

    if (shouldSave && typeof window !== 'undefined' && window.electronAPI) {
      const saved = await this._persistCloningReportFiles(record, {
        processSvg: protocol.processSvg,
        gelSvg: includeGelFigure ? protocol.gelSvg : '',
        csvOligoSheet: protocol.csvOligoSheet,
        markdownForFile: (gelRef, processRef) => {
          let content = protocol.markdown;
          if (processRef && protocol.processSvg) {
            content = content.replace(CloningProtocolGenerator.svgToDataUri(protocol.processSvg), () => processRef);
          }
          if (gelRef && protocol.gelSvg) {
            content = content.replace(CloningProtocolGenerator.svgToDataUri(protocol.gelSvg), () => gelRef);
          }
          return content;
        },
      });
      saveCancelled = Boolean(saved.cancelled);
      temporary = Boolean(saved.temporary);
      reportFilePath = saved.reportFilePath;
      processSvgFilePath = saved.processSvgFilePath;
      gelSvgFilePath = saved.gelSvgFilePath;
      oligoCsvFilePath = saved.oligoCsvFilePath;
    }

    if (!saveCancelled && shouldOpenInTab && typeof window !== 'undefined' && typeof window.electronAPI?.openMarkdownViewer === 'function') {
      try {
        viewerResult = await window.electronAPI.openMarkdownViewer({
          ...(reportFilePath ? { filePath: reportFilePath } : { content: protocol.markdown }),
          title: protocol.reportTitle,
          openInWindow: false,
        });
        openedInTab = Boolean(viewerResult?.success && !viewerResult.canceled && !viewerResult.cancelled);
      } catch {
        openedInTab = false;
      }
    }

    const cancelled = saveCancelled || Boolean(viewerResult?.canceled || viewerResult?.cancelled);
    const fileStatus = (requested, filePath) => {
      if (!shouldSave || !requested) return 'not_requested';
      if (filePath) return 'saved';
      return saveCancelled ? 'cancelled' : 'not_saved';
    };
    const reportMeta = {
      ...(cancelled ? { cancelled: true, success: false } : {}),
      verificationStatus: protocol.verificationStatus,
      reportEvidence: protocol.reportEvidence,
      delivery: {
        report: temporary ? 'temporary' : fileStatus(true, reportFilePath),
        viewer: !shouldOpenInTab ? 'not_requested' : openedInTab ? 'opened' : cancelled ? 'cancelled' : 'not_opened',
        figure: fileStatus(protocol.gelSvg, gelSvgFilePath),
        processFigure: fileStatus(protocol.processSvg, processSvgFilePath),
        csv: fileStatus(protocol.csvOligoSheet, oligoCsvFilePath),
      },
      reportTitle: protocol.reportTitle,
      reportFilePath,
      processSvgFilePath,
      gelSvgFilePath,
      oligoCsvFilePath,
      openedInTab,
      ...(openedInTab && viewerResult?.documentId != null ? { documentId: viewerResult.documentId } : {}),
      ...(openedInTab && viewerResult?.contextId ? { contextId: viewerResult.contextId } : {}),
      ...(openedInTab && viewerResult?.windowTitle ? { windowTitle: viewerResult.windowTitle } : {}),
    };

    if (format === 'markdown') {
      return {
        success: true,
        constructId: record.constructId,
        constructName: record.name,
        method: protocol.method,
        ...reportMeta,
        processSvg: protocol.processSvg,
        gelSvg: protocol.gelSvg,
        markdown: protocol.markdown,
      };
    }
    return {
      ...protocol,
      ...reportMeta,
    };
  }

  // --- domesticate_sequence ---

  async domesticateSequence(params = {}) {
    const { CloningStrategyPlanner } = this._getModules();
    const filePath = params.filePath || params.templateFilePath;
    const seqRef = params.sequence
      ? { sequence: params.sequence }
      : filePath
        ? {
            filePath,
            ...(Array.isArray(params.geneNames) && params.geneNames.length ? { geneNames: params.geneNames } : {}),
            ...(params.geneName ? { geneName: params.geneName } : {}),
            ...(params.start !== undefined ? { start: params.start } : {}),
            ...(params.end !== undefined ? { end: params.end } : {}),
          }
        : params.geneName
          ? { geneName: params.geneName, chromosome: params.chromosome }
          : params.constructId
            ? { constructId: params.constructId }
            : null;
    if (!seqRef) throw new Error('sequence, filePath, geneName, or constructId is required.');
    const resolved = await this._resolveRef(seqRef, 'coding sequence', 'domesticate_sequence');
    const enzymes = Array.isArray(params.enzymes)
      ? params.enzymes
      : String(params.enzymes || '')
          .split(/[,\s]+/)
          .filter(Boolean);
    if (!enzymes.length) throw new Error('enzymes list is required.');

    return CloningStrategyPlanner.domesticateSequence(resolved.sequence, enzymes, {
      host: params.host || 'ecoli',
      frame: Number(params.frame) || 0,
    });
  }

  // --- list_cloning_constructs ---

  async listCloningConstructs(params = {}) {
    return {
      success: true,
      ...this.store.list({ limit: params.limit || 25, operation: params.operation }),
    };
  }

  // --- get_cloning_construct ---

  async getCloningConstruct(params = {}) {
    if (!params.constructId) throw new Error('constructId is required.');
    const record = this.store.get(params.constructId);
    if (!record) {
      return { success: false, error: `Construct "${params.constructId}" not found.` };
    }
    const { CloningOperations } = this._getModules();
    const response = {
      success: true,
      ...this.store.summarize(record),
      features: record.features,
      primers: record.primers,
      warnings: record.warnings,
      detail: record.detail,
      verificationReport: record.verificationReport,
      iterations: record.iterations,
    };
    if (params.includeSequence === true) {
      response.sequence = record.sequence;
    }
    if (params.format === 'genbank') {
      response.genbank = CloningOperations.toGenBank(record);
    } else if (params.format === 'fasta') {
      response.fasta = CloningOperations.toFasta(record);
    }
    return response;
  }

  // --- open_construct_in_tab ---

  async _persistConstructGenBankForTab(record) {
    const { CloningOperations } = this._getModules();
    const gbkText = CloningOperations.toGenBank(record);
    const safeBase = String(record.name || record.constructId || 'construct')
      .replace(/[^a-zA-Z0-9._-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'construct';

    if (typeof window === 'undefined' || !window.electronAPI) {
      return null;
    }

    const versioned = window.electronAPI.writeNewFile;
    const write = versioned || window.electronAPI.writeFile;
    const stem = safeBase.replace(/\.gbk?$/i, '');
    const fileName = (versioned ? window.ProjectArtifacts.versionedBase(stem, record.constructId) : stem) + '.gbk';
    // Prefer saving into the project's plasmids/ (circular) or amplicons/ (linear PCR)
    // directory (sibling of genomes/) so the artifact persists as a real project file.
    const refPath = record.metadata?.sourceFiles?.vectorFilePath || record.metadata?.sourceFiles?.insertFilePath || null;
    if (refPath && typeof write === 'function') {
      const normalized = String(refPath).replace(/\\/g, '/');
      const lastSlash = normalized.lastIndexOf('/');
      if (lastSlash > 0) {
        const dir = normalized.slice(0, lastSlash);
        const candidates = [];
        if (/\/genomes$/i.test(dir)) {
          const targetSubdir = record.operation === 'pcr' && record.topology !== 'circular' ? 'amplicons' : 'plasmids';
          candidates.push(`${dir.slice(0, -'/genomes'.length)}/${targetSubdir}/${fileName}`);
        }
        candidates.push(`${dir}/${fileName}`);
        for (const destPath of candidates) {
          try {
            const written = await write(destPath, gbkText);
            if (written?.success) {
              return written.filePath || destPath;
            }
          } catch {
            // Try next candidate or fall back to temp file
          }
        }
      }
    }

    if (typeof window.electronAPI.createTempFile === 'function') {
      try {
        const temp = await window.electronAPI.createTempFile(fileName, gbkText);
        if (temp?.success && temp.filePath) {
          return temp.filePath;
        }
      } catch {
        // Fall through to in-tab rendering
      }
    }
    return null;
  }

  async openConstructInTab(params = {}) {
    if (!params.constructId) throw new Error('constructId is required.');
    const record = this.store.get(params.constructId);
    if (!record) {
      throw new Error(`Construct "${params.constructId}" not found.`);
    }

    const openPlasmidView = params.openPlasmidView !== false;
    const openSourceFiles = params.openSourceFiles !== false;
    const useNewTab = params.newTab !== false;
    const savePrimers = params.savePrimers !== false;
    const openedSourceTabs = [];

    // Collect any source genome/plasmid files (e.g., ECOLI.gbk + PBR322.gb) that the user expects to see open
    const explicitSourcePaths = Array.isArray(params.sourceFilePaths) ? params.sourceFilePaths : [];
    const recordedSources = [
      record.metadata?.sourceFiles?.insertFilePath,
      record.metadata?.sourceFiles?.vectorFilePath,
      ...explicitSourcePaths,
    ].filter((p, i, arr) => typeof p === 'string' && p.trim() && arr.indexOf(p) === i);

    const canManageTabs = Boolean(
      this.chatManager &&
        typeof this.chatManager.createGenomeTab === 'function' &&
        typeof window !== 'undefined' &&
        typeof window.ipcRenderer?.invoke === 'function'
    );

    if (canManageTabs && openSourceFiles && recordedSources.length > 0) {
      const openPaths = new Set();
      if (this.app?.loadedGenomePath) openPaths.add(this.app.loadedGenomePath);
      try {
        const existingTabs = await window.ipcRenderer.invoke('window-tabs:list');
        for (const t of existingTabs?.tabs || existingTabs || []) {
          if (t?.filePath) openPaths.add(t.filePath);
          if (t?.loadedGenomePath) openPaths.add(t.loadedGenomePath);
        }
      } catch {
        /* Best-effort deduplication of already-open tabs. */
      }

      let activeTabIsBlank = !this.app?.fileManager?.hasLoadedGenome?.();
      const vectorFilePath = record.metadata?.sourceFiles?.vectorFilePath || null;
      const vectorIsCircularPlasmid = Boolean(
        vectorFilePath &&
          (record.metadata?.vectorLengthBp ? record.metadata.vectorLengthBp <= 50000 : true)
      );
      for (const filePath of recordedSources) {
        if (openPaths.has(filePath)) continue;
        const shouldOpenPlasmid = openPlasmidView && vectorIsCircularPlasmid && filePath === vectorFilePath;
        try {
          const fileSvc = this.chatManager.services?.file || this.chatManager.services?.fileOperations;
          if (activeTabIsBlank && this.app?.fileManager && typeof fileSvc?.loadGenomeFile === 'function') {
            const loaded = await fileSvc.loadGenomeFile({ filePath });
            if (loaded?.success) {
              activeTabIsBlank = false;
              openPaths.add(filePath);
              let plasmidViewOpened = false;
              if (shouldOpenPlasmid && typeof this.app?.plasmidView?.setOpen === 'function') {
                try {
                  plasmidViewOpened = Boolean(this.app.plasmidView.setOpen(true, { revealControls: true }));
                } catch {
                  plasmidViewOpened = false;
                }
              }
              openedSourceTabs.push({
                filePath,
                target: 'active_tab',
                genomeName: loaded.genomeName || null,
                genomeLoadId: loaded.genomeLoadId || this.app?.genomeLoadId || null,
                plasmidViewOpened,
              });
              continue;
            }
          }
          const created = await this.chatManager.createGenomeTab({ filePath });
          if (created?.success) {
            openPaths.add(filePath);
            let plasmidViewOpened = false;
            if (
              shouldOpenPlasmid &&
              created.windowId &&
              typeof this.chatManager.executeToolViaWorkspaceGateway === 'function'
            ) {
              try {
                const modeRes = await this.chatManager.executeToolViaWorkspaceGateway('set_display_mode', {
                  windowId: created.windowId,
                  mode: 'plasmid',
                });
                plasmidViewOpened = Boolean((modeRes?.result ?? modeRes)?.success);
              } catch {
                plasmidViewOpened = false;
              }
            }
            openedSourceTabs.push({
              filePath,
              target: 'new_tab',
              windowId: created.windowId,
              genomeName: created.genomeName || null,
              plasmidViewOpened,
            });
          }
        } catch {
          /* Non-fatal: continue opening construct even if one source tab fails. */
        }
      }
    }

    // Open the verified recombinant construct in its own dedicated tab when multi-tab IPC is available
    if (canManageTabs && useNewTab) {
      const constructFilePath = await this._persistConstructGenBankForTab(record);
      if (constructFilePath) {
        try {
          const constructTab = await this.chatManager.createGenomeTab({ filePath: constructFilePath });
          if (constructTab?.success && constructTab.windowId) {
            let plasmidViewOpened = false;
            if (
              openPlasmidView &&
              record.topology === 'circular' &&
              typeof this.chatManager.executeToolViaWorkspaceGateway === 'function'
            ) {
              try {
                const modeRes = await this.chatManager.executeToolViaWorkspaceGateway('set_display_mode', {
                  windowId: constructTab.windowId,
                  mode: 'plasmid',
                });
                const unwrapped = modeRes?.result ?? modeRes;
                plasmidViewOpened = Boolean(unwrapped?.success);
              } catch {
                plasmidViewOpened = false;
              }
            }

            let savedPrimerCount = 0;
            const savedPrimers = [];
            if (
              savePrimers &&
              record.primers?.length &&
              typeof this.chatManager.executeToolViaWorkspaceGateway === 'function'
            ) {
              const { CloningOperations } = this._getModules();
              const recSeq = String(record.sequence || '').toUpperCase();
              const doubledSeq = record.topology === 'circular' ? recSeq + recSeq : recSeq;
              const gbkLocus = (record.name || 'product').replace(/\s+/g, '_').slice(0, 16);
              const recChr = constructTab.chromosome || gbkLocus;
              for (const p of record.primers) {
                if (!p?.sequence) continue;
                const requestedName = p.name || `${record.name}_${p.role || 'primer'}`;
                try {
                  const fullSeq = String(p.sequence).toUpperCase().replace(/[^ACGTN]/g, '');
                  const tailLen = String(p.fivePrimeTail || '').replace(/[^ACGTN]/gi, '').length;
                  const coreSeq = tailLen > 0 && tailLen < fullSeq.length ? fullSeq.slice(tailLen) : fullSeq;
                  const isRev = /rev|bottom/i.test(String(p.role || ''));
                  let start = 1;
                  let end = Math.min(recSeq.length, fullSeq.length || 1);
                  let strand = isRev ? -1 : 1;
                  if (record.operation === 'pcr' && recSeq.length >= fullSeq.length) {
                    if (isRev) {
                      start = Math.max(1, recSeq.length - fullSeq.length + 1);
                      end = recSeq.length;
                      strand = -1;
                    } else {
                      start = 1;
                      end = fullSeq.length;
                      strand = 1;
                    }
                  } else if (coreSeq) {
                    let fwdIdx = recSeq.indexOf(coreSeq);
                    if (fwdIdx < 0 && record.topology === 'circular') {
                      const wrapped = doubledSeq.indexOf(coreSeq);
                      if (wrapped >= 0 && wrapped < recSeq.length) fwdIdx = wrapped;
                    }
                    const rcCore = CloningOperations?.reverseComplement?.(coreSeq) || '';
                    let revIdx = rcCore ? recSeq.indexOf(rcCore) : -1;
                    if (revIdx < 0 && rcCore && record.topology === 'circular') {
                      const wrapped = doubledSeq.indexOf(rcCore);
                      if (wrapped >= 0 && wrapped < recSeq.length) revIdx = wrapped;
                    }
                    if (!isRev && fwdIdx >= 0) {
                      start = fwdIdx + 1;
                      end = Math.min(recSeq.length, fwdIdx + coreSeq.length);
                      strand = 1;
                    } else if (revIdx >= 0) {
                      start = revIdx + 1;
                      end = Math.min(recSeq.length, revIdx + rcCore.length);
                      strand = -1;
                    } else if (fwdIdx >= 0) {
                      start = fwdIdx + 1;
                      end = Math.min(recSeq.length, fwdIdx + coreSeq.length);
                      strand = 1;
                    }
                  }
                  const pr = await this.chatManager.executeToolViaWorkspaceGateway('save_primer', {
                    windowId: constructTab.windowId,
                    chromosome: recChr,
                    start,
                    end,
                    strand,
                    name: requestedName,
                    sequence: p.sequence,
                    fivePrimeTail: p.fivePrimeTail || '',
                    tm: p.tm,
                    gcContent: p.gcContent,
                    tags: [record.operation === 'pcr' ? 'pcr' : 'cloning', record.operation || 'construct'],
                    description: `Construct ${record.constructId} (${p.role || 'primer'}, Tm ${p.tm ?? '?'}°C)`,
                    onNameConflict: 'rename',
                  });
                  const unwrapped = pr?.result ?? pr;
                  const inner =
                    unwrapped?.result && typeof unwrapped.result === 'object' ? unwrapped.result : unwrapped;
                  if (inner?.success !== false) {
                    savedPrimerCount++;
                    savedPrimers.push({
                      name: inner?.savedName || inner?.primer?.name || requestedName,
                      requestedName,
                      role: p.role || 'primer',
                      success: true,
                      target: 'construct_tab',
                      windowId: constructTab.windowId,
                      chromosome: recChr,
                    });
                  } else {
                    savedPrimers.push({
                      name: requestedName,
                      requestedName,
                      role: p.role || 'primer',
                      success: false,
                      target: 'construct_tab',
                      windowId: constructTab.windowId,
                      chromosome: recChr,
                      error: inner?.error || 'Failed to save primer',
                    });
                  }
                } catch (err) {
                  savedPrimers.push({
                    name: requestedName,
                    requestedName,
                    role: p.role || 'primer',
                    success: false,
                    target: 'construct_tab',
                    windowId: constructTab.windowId,
                    chromosome: recChr,
                    error: err?.message || String(err),
                  });
                }
              }
            }

            // Focus the newly constructed plasmid tab so it is immediately visible to the user
            try {
              await window.ipcRenderer.invoke('window-tabs:switch', constructTab.windowId);
            } catch {
              /* Non-fatal if tab switch channel is unavailable. */
            }

            return {
              success: true,
              constructId: record.constructId,
              recordKey: record.name,
              filePath: constructFilePath,
              windowId: constructTab.windowId,
              genomeName: constructTab.genomeName || null,
              chromosome: constructTab.chromosome || (record.name || 'product').replace(/\s+/g, '_').slice(0, 16),
              topology: record.topology,
              length: record.length,
              savedPrimerCount,
              savedPrimers,
              plasmidViewOpened,
              openedSourceTabs,
            };
          }
        } catch {
          /* Fall through to direct in-tab browser rendering below. */
        }
      }
    }

    if ((useNewTab && canManageTabs) || this.app.loadedGenomePath || Object.keys(this.app.currentSequence || {}).length) {
      throw new Error('Could not open an isolated product tab. Export the product to open it separately.');
    }
    const inTab = await this.store.openInBrowser(params.constructId, this.app, {
      openPlasmidView,
      savePrimers,
    });
    return {
      ...inTab,
      openedSourceTabs,
    };
  }

  // --- optimize_pcr_primers (Autonomous Closed-Loop PCR Design & Optimization) ---

  async optimizePcrPrimers(params = {}) {
    const { ExperimentDesignEngine } = this._getModules();
    const resolvedProtocols = await this._resolveProtocols(params, { method: 'pcr', partCount: 1 });

    // Resolve target sequence + genomic metadata via PrimerService when available,
    // or directly via CloningArtifactStore / raw sequence.
    const working = { ...params };
    let targetName = params.name || params.geneName || (Array.isArray(params.geneNames) ? params.geneNames.join('_') : null) || 'pcr_target';
    let sourceFilePath = params.filePath || params.templateFilePath || null;
    let template = null;

    const primerSvc = this.chatManager?.services?.primer || null;
    const hasFileOrConstructOnly = Boolean(!working.targetSequence && (working.constructId || working.insert));

    if (!working.targetSequence && !hasFileOrConstructOnly && primerSvc && typeof primerSvc._resolveTargetSequence === 'function') {
      await primerSvc._resolveTargetSequence(working);
      if (working.targetMetadata?.geneName) targetName = working.targetMetadata.geneName;
      if (working.targetMetadata?.filePath) sourceFilePath = working.targetMetadata.filePath;
    } else if (!working.targetSequence) {
      const targetRef =
        working.insert ||
        (working.constructId
          ? { constructId: working.constructId }
          : working.filePath
            ? {
                filePath: working.filePath,
                ...(Array.isArray(working.geneNames) && working.geneNames.length ? { geneNames: working.geneNames } : {}),
                ...(working.geneName ? { geneName: working.geneName } : {}),
                ...(working.start !== undefined ? { start: working.start } : {}),
                ...(working.end !== undefined ? { end: working.end } : {}),
                ...(working.upstreamBp !== undefined ? { upstreamBp: working.upstreamBp } : {}),
                ...(working.downstreamBp !== undefined ? { downstreamBp: working.downstreamBp } : {}),
              }
            : working.geneName || (Array.isArray(working.geneNames) && working.geneNames.length)
              ? {
                  ...(Array.isArray(working.geneNames) && working.geneNames.length ? { geneNames: working.geneNames } : {}),
                  ...(working.geneName ? { geneName: working.geneName } : {}),
                  ...(working.chromosome ? { chromosome: working.chromosome } : {}),
                  ...(working.upstreamBp !== undefined ? { upstreamBp: working.upstreamBp } : {}),
                  ...(working.downstreamBp !== undefined ? { downstreamBp: working.downstreamBp } : {}),
                }
              : working.chromosome
                ? {
                    chromosome: working.chromosome,
                    ...(working.start !== undefined ? { start: working.start } : {}),
                    ...(working.end !== undefined ? { end: working.end } : {}),
                  }
                : null);
      if (!targetRef) {
        throw new Error('targetSequence, geneName, geneNames, filePath, constructId, or chromosome/start/end is required.');
      }
      const resolved = await this._resolveRef(targetRef, 'PCR target', 'optimize_pcr_primers');
      working.targetSequence = resolved.sequence;
      if (resolved.name) targetName = params.name || resolved.name;
      if (resolved.sourceFilePath) sourceFilePath = resolved.sourceFilePath;
    }

    // Resolve full template for independent genome/plasmid-wide off-target verification
    if (params.pcrTemplate) {
      template = await this._resolveRef(params.pcrTemplate, 'pcrTemplate', 'optimize_pcr_primers');
    } else if (sourceFilePath) {
      try {
        template = await this._resolveRef({ filePath: sourceFilePath }, 'full PCR template', 'optimize_pcr_primers');
      } catch {
        template = null;
      }
    } else {
      const chr = working.targetMetadata?.chromosome || params.chromosome || null;
      if (chr && this.app?.currentSequence?.[chr]) {
        template = {
          name: chr,
          sequence: this.app.currentSequence[chr],
          topology: 'linear',
          features: this.app?.currentAnnotations?.[chr] || [],
        };
      }
    }

    // Gather additional loaded chromosomes/plasmids for multi-record off-target screening
    const backgroundTemplates = [];
    if (this.app?.currentSequence && typeof this.app.currentSequence === 'object') {
      const primaryChr = working.targetMetadata?.chromosome || params.chromosome || template?.name || null;
      for (const [chrKey, chrSeq] of Object.entries(this.app.currentSequence)) {
        if (chrKey === primaryChr || !chrSeq || typeof chrSeq !== 'string') continue;
        backgroundTemplates.push({ name: chrKey, sequence: chrSeq, topology: 'linear' });
      }
    }
    const wildTypeTemplate = params.wildTypeTemplate
      ? await this._resolveRef(params.wildTypeTemplate, 'wildTypeTemplate', 'optimize_pcr_primers')
      : null;

    const opt = ExperimentDesignEngine.optimizePcrPrimers({
      targetSequence: working.targetSequence,
      targetName,
      template,
      backgroundTemplates,
      wildTypeTemplate,
      targetCoordinates:
        Number.isFinite(Number(working.targetMetadata?.start)) && Number.isFinite(Number(working.targetMetadata?.end))
          ? { start: Number(working.targetMetadata.start), end: Number(working.targetMetadata.end) }
          : null,
      assayType: params.assayType || 'pcr',
      targetTm: params.targetTm,
      tmTolerance: params.tmTolerance,
      maxTmDifference: params.maxTmDifference,
      minPrimerLength: params.minPrimerLength,
      maxPrimerLength: params.maxPrimerLength,
      minProductSize: params.minProductSize,
      maxProductSize: params.maxProductSize,
      minGcContent: params.minGcContent,
      maxGcContent: params.maxGcContent,
      requireGcClamp: params.requireGcClamp,
      avoidHairpin: params.avoidHairpin,
      requiredAmpliconStart: working.requiredAmpliconStart,
      requiredAmpliconEnd: working.requiredAmpliconEnd,
      preserveCoordinates: Boolean(working.targetMetadata),
      searchWindow: params.searchWindow,
      excludeSequences: params.excludeSequences,
      excludeIntervals: params.excludeIntervals,
      protocols: resolvedProtocols,
      maxIterations: params.maxIterations || 5,
      strictSpecificity: params.strictSpecificity !== false,
      signal: params.signal || params.__executionContext?.signal || null,
      onProgress: params.onProgress || params.__executionContext?.onProgress || null,
    });

    const decoratedPair =
      opt.pair && working.targetMetadata && primerSvc && typeof primerSvc._decoratePrimerPair === 'function'
        ? primerSvc._decoratePrimerPair(opt.pair, working.targetMetadata)
        : opt.pair;

    const baseLabel = String(params.name || targetName || 'pcr_amplicon')
      .replace(/[^a-zA-Z0-9._-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'pcr_amplicon';

    let artifact = null;
    let resolvedPrimers = null;
    if (opt.pcrProduct?.sequence && decoratedPair) {
      const rawEntries = [
        {
          role: 'forward',
          name: params.forwardName || `${baseLabel}_F`,
          sequence: decoratedPair.forward.sequence,
          fivePrimeTail: '',
          tm: opt.pcrProduct.thermodynamics?.forwardAnnealTm ?? decoratedPair.forward.tm,
          gcContent: decoratedPair.forward.gcContent,
        },
        {
          role: 'reverse',
          name: params.reverseName || `${baseLabel}_R`,
          sequence: decoratedPair.reverse.sequence,
          fivePrimeTail: '',
          tm: opt.pcrProduct.thermodynamics?.reverseAnnealTm ?? decoratedPair.reverse.tm,
          gcContent: decoratedPair.reverse.gcContent,
        },
      ];
      const nameRes = this._resolvePrimerEntryNames(rawEntries);
      const [fwdEntry, revEntry] = nameRes.primers;
      resolvedPrimers = {
        forward: {
          ...decoratedPair.forward,
          name: fwdEntry.name,
          suggestedName: fwdEntry.existingLibraryMatch?.name || fwdEntry.name,
          ...(fwdEntry.renamedFrom ? { renamedFrom: fwdEntry.renamedFrom } : {}),
        },
        reverse: {
          ...decoratedPair.reverse,
          name: revEntry.name,
          suggestedName: revEntry.existingLibraryMatch?.name || revEntry.name,
          ...(revEntry.renamedFrom ? { renamedFrom: revEntry.renamedFrom } : {}),
        },
        tmDifference: opt.pcrProduct.thermodynamics?.tmDifference ?? decoratedPair.tmDifference,
        recommendedTa: opt.recommendedTaC,
      };

      const pcrSelectionSource = resolvedProtocols?.explicitSlots?.pcr
        ? resolvedProtocols.sources?.pcr === 'turn_reference'
          ? 'user_protocol_reference'
          : 'protocol_pinned'
        : 'auto_ranked';
      const pcrPinnedProtocol =
        resolvedProtocols?.explicitSlots?.pcr && resolvedProtocols.pcr
          ? {
              id: resolvedProtocols.pcr.id,
              name: resolvedProtocols.pcr.name,
              category: resolvedProtocols.pcr.category,
              method: 'pcr',
              source: resolvedProtocols.sources?.pcr || 'explicit_param',
            }
          : null;

      artifact = this.store.save({
        name: params.name || `${baseLabel}_PCR_amplicon`,
        sequence: opt.pcrProduct.sequence,
        topology: 'linear',
        operation: 'pcr',
        features: opt.pcrProduct.features || [],
        primers: nameRes.primers,
        parentIds: [],
        summary: opt.pcrProduct.summary || [],
        detail: opt.pcrProduct.detail || [],
        warnings: opt.pcrProduct.warnings || [],
        verificationReport: opt.verification,
        iterations: opt.iterations,
        metadata: {
          location: opt.pcrProduct.location,
          ampliconCount: opt.pcrProduct.ampliconCount,
          offTargetAmplicons: opt.pcrProduct.offTargetAmplicons,
          selfPrimingAmplicons: opt.pcrProduct.selfPrimingAmplicons,
          thermodynamics: opt.pcrProduct.thermodynamics,
          ampliconLengthBp: opt.pcrProduct.sequence.length,
          assayType: opt.assayType,
          initialMethod: 'pcr',
          strategySelectionSource: pcrSelectionSource,
          pinnedProtocol: pcrPinnedProtocol,
          protocolIds: resolvedProtocols?.ids || null,
          ...(sourceFilePath ? { sourceFiles: { insertFilePath: sourceFilePath } } : {}),
        },
      });
    }

    return {
      success: opt.success,
      status: opt.status,
      assayType: opt.assayType,
      constructId: artifact?.constructId || null,
      sha256: artifact?.sha256 || null,
      constructName: artifact?.name || null,
      constructLength: artifact?.length || null,
      constructTopology: artifact?.topology || 'linear',
      repaired: opt.repaired,
      optimizationOutcome: opt.optimizationOutcome,
      expandedShortTarget: Boolean(opt.expandedShortTarget),
      totalIterations: opt.totalIterations,
      initialPenaltyScore: opt.initialPenaltyScore,
      finalPenaltyScore: opt.finalPenaltyScore,
      improvementDelta: opt.improvementDelta,
      iterations: opt.iterations,
      primers: resolvedPrimers,
      target: decoratedPair?.target || working.targetMetadata || null,
      verification: opt.verification,
      recommendedTaC: opt.recommendedTaC,
      recommendedGelPercentage: opt.recommendedGelPercentage,
      recommendedLadder: opt.recommendedLadder,
      protocolUsed: resolvedProtocols?.pcr
        ? {
            id: resolvedProtocols.pcr.id,
            name: resolvedProtocols.pcr.name,
            vendor: resolvedProtocols.pcr.vendor,
            source: resolvedProtocols.sources?.pcr || 'active_preset',
          }
        : null,
      strategySelectionSource: artifact?.metadata?.strategySelectionSource || 'auto_ranked',
      pinnedProtocol: artifact?.metadata?.pinnedProtocol || null,
    };
  }

  // --- optimize_diagnostic_digest (Autonomous Multi-Enzyme Diagnostic Digest Optimizer) ---

  async optimizeDiagnosticDigest(params = {}) {
    const { ExperimentDesignEngine } = this._getModules();
    const constructRef =
      params.construct ||
      (params.constructId
        ? { constructId: params.constructId }
        : params.filePath
          ? { filePath: params.filePath }
          : params.chromosome
            ? { chromosome: params.chromosome }
            : params.sequence
              ? { sequence: params.sequence, topology: params.topology || 'circular', name: params.name || 'Construct' }
              : null);
    const resolvedConstruct = await this._resolveRef(constructRef, 'construct', 'optimize_diagnostic_digest');
    const artifact = params.constructId ? this.store.get(params.constructId) : null;

    const refInput =
      params.reference ||
      params.emptyVector ||
      (params.referenceConstructId
        ? { constructId: params.referenceConstructId }
        : params.referenceFilePath || params.emptyVectorFilePath
          ? { filePath: params.referenceFilePath || params.emptyVectorFilePath }
          : params.referenceChromosome
            ? { chromosome: params.referenceChromosome }
            : null);
    const resolvedRef = refInput
      ? await this._resolveRef(refInput, 'reference / empty vector', 'optimize_diagnostic_digest')
      : null;

    const insertInterval =
      Number.isFinite(Number(params.insertStart)) && Number.isFinite(Number(params.insertEnd))
        ? { start: Number(params.insertStart), end: Number(params.insertEnd) }
        : artifact?.metadata?.insertInterval || null;

    return ExperimentDesignEngine.optimizeDiagnosticDigest({
      construct: {
        name: params.name || resolvedConstruct.name,
        sequence: resolvedConstruct.sequence,
        topology: params.topology || resolvedConstruct.topology,
        insertInterval,
      },
      reference: resolvedRef,
      checkInvertedOrientation: params.checkInvertedOrientation !== false,
      candidateEnzymes: params.candidateEnzymes,
      maxEnzymes: params.maxEnzymes || 2,
      gelPercentages: params.gelPercentages,
      minBandSizeBp: params.minBandSizeBp,
      maxBands: params.maxBands,
      topN: params.topN || 5,
    });
  }

  // --- run_experiment_design_workflow (Unified Autonomous Design, Optimization & Execution Route) ---

  async runExperimentDesignWorkflow(params = {}) {
    const { ExperimentDesignEngine } = this._getModules();
    return ExperimentDesignEngine.runWorkflow(this, params);
  }
}

if (typeof window !== 'undefined') window.CloningService = CloningService;
if (typeof module !== 'undefined' && module.exports) module.exports = CloningService;

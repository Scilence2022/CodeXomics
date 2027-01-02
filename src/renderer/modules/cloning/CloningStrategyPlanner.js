'use strict';

/**
 * CloningStrategyPlanner - Automated molecular cloning strategy analysis,
 * vector/MCS profiling, codon-aware synonymous domestication, and fusion
 * reading-frame verification.
 */
class CloningStrategyPlanner {
  // Standard / Bacterial (NCBI Table 1 / 11) codon -> amino acid table
  static CODON_TABLE = Object.freeze({
    TTT: 'F', TTC: 'F', TTA: 'L', TTG: 'L',
    CTT: 'L', CTC: 'L', CTA: 'L', CTG: 'L',
    ATT: 'I', ATC: 'I', ATA: 'I', ATG: 'M',
    GTT: 'V', GTC: 'V', GTA: 'V', GTG: 'V',
    TCT: 'S', TCC: 'S', TCA: 'S', TCG: 'S',
    CCT: 'P', CCC: 'P', CCA: 'P', CCG: 'P',
    ACT: 'T', ACC: 'T', ACA: 'T', ACG: 'T',
    GCT: 'A', GCC: 'A', GCA: 'A', GCG: 'A',
    TAT: 'Y', TAC: 'Y', TAA: '*', TAG: '*',
    CAT: 'H', CAC: 'H', CAA: 'Q', CAG: 'Q',
    AAT: 'N', AAC: 'N', AAA: 'K', AAG: 'K',
    GAT: 'D', GAC: 'D', GAA: 'E', GAG: 'E',
    TGT: 'C', TGC: 'C', TGA: '*', TGG: 'W',
    CGT: 'R', CGC: 'R', CGA: 'R', CGG: 'R',
    AGT: 'S', AGC: 'S', AGA: 'R', AGG: 'R',
    GGT: 'G', GGC: 'G', GGA: 'G', GGG: 'G',
  });

  // Preferred synonymous codon order per host (most preferred first)
  static HOST_CODON_PREFERENCE = Object.freeze({
    ecoli: {
      F: ['TTT', 'TTC'],
      L: ['CTG', 'TTA', 'TTG', 'CTT', 'CTC', 'CTA'],
      I: ['ATT', 'ATC', 'ATA'],
      M: ['ATG'],
      V: ['GTG', 'GTT', 'GTC', 'GTA'],
      S: ['AGC', 'TCT', 'TCC', 'AGT', 'TCG', 'TCA'],
      P: ['CCG', 'CCA', 'CCT', 'CCC'],
      T: ['ACC', 'ACG', 'ACT', 'ACA'],
      A: ['GCG', 'GCC', 'GCA', 'GCT'],
      Y: ['TAT', 'TAC'],
      '*': ['TAA', 'TGA', 'TAG'],
      H: ['CAT', 'CAC'],
      Q: ['CAG', 'CAA'],
      N: ['AAC', 'AAT'],
      K: ['AAA', 'AAG'],
      D: ['GAT', 'GAC'],
      E: ['GAA', 'GAG'],
      C: ['TGC', 'TGT'],
      W: ['TGG'],
      R: ['CGT', 'CGC', 'CGG', 'CGA', 'AGA', 'AGG'],
      G: ['GGC', 'GGT', 'GGG', 'GGA'],
    },
    human: {
      F: ['TTC', 'TTT'],
      L: ['CTG', 'CTC', 'TTG', 'CTT', 'TTA', 'CTA'],
      I: ['ATC', 'ATT', 'ATA'],
      M: ['ATG'],
      V: ['GTG', 'GTC', 'GTT', 'GTA'],
      S: ['AGC', 'TCC', 'TCT', 'AGT', 'TCA', 'TCG'],
      P: ['CCC', 'CCT', 'CCA', 'CCG'],
      T: ['ACC', 'ACA', 'ACT', 'ACG'],
      A: ['GCC', 'GCT', 'GCA', 'GCG'],
      Y: ['TAC', 'TAT'],
      '*': ['TGA', 'TAA', 'TAG'],
      H: ['CAC', 'CAT'],
      Q: ['CAG', 'CAA'],
      N: ['AAC', 'AAT'],
      K: ['AAG', 'AAA'],
      D: ['GAC', 'GAT'],
      E: ['GAG', 'GAA'],
      C: ['TGC', 'TGT'],
      W: ['TGG'],
      R: ['CGG', 'CGC', 'AGA', 'AGG', 'CGT', 'CGA'],
      G: ['GGC', 'GGG', 'GGA', 'GGT'],
    },
  });

  static COMMON_CLONING_ENZYMES = Object.freeze([
    'EcoRI', 'BamHI', 'HindIII', 'XhoI', 'NdeI', 'NcoI', 'NheI', 'XbaI',
    'SalI', 'SpeI', 'NotI', 'KpnI', 'SacI', 'PstI', 'AgeI', 'BglII',
    'ClaI', 'MluI', 'SphI', 'AvrII', 'PacI', 'SbfI', 'AscI', 'EcoRV', 'SmaI',
  ]);

  static GOLDEN_GATE_ENZYMES = Object.freeze(['BsaI', 'BsmBI', 'BbsI', 'SapI', 'PaqCI']);

  static _getCloning() {
    if (typeof window !== 'undefined' && window.CloningOperations) return window.CloningOperations;
    if (typeof require === 'function') return require('../CloningOperations');
    throw new Error('CloningOperations is not loaded.');
  }

  static translateDNA(sequence, frame = 0) {
    const seq = String(sequence || '').toUpperCase().replace(/[^ACGT]/g, '');
    let protein = '';
    for (let i = frame; i + 2 < seq.length; i += 3) {
      const codon = seq.slice(i, i + 3);
      protein += CloningStrategyPlanner.CODON_TABLE[codon] || 'X';
    }
    return protein;
  }

  /**
   * Profile a vector sequence: find unique/dual cutters, Type IIS sites,
   * essential backbone features (ori/marker), and MCS cluster region.
   */
  static analyzeVector(vectorSeq, { topology = 'circular', features = [], database = null } = {}) {
    const Cloning = this._getCloning();
    const db = database || Cloning.enzymeDatabase();
    const seq = Cloning.cleanSequence(vectorSeq, 'Vector');

    const essentialPattern = /\b(ori|rep_origin|colE1|p15A|pMB1|ampR|kanR|cmR|specR|bla|neo|cat|resistance)\b/i;
    const essentialIntervals = (features || [])
      .filter(f => essentialPattern.test(`${f.type || ''} ${f.name || ''} ${f.qualifiers?.product || ''}`))
      .map(f => ({ name: f.name || f.type, start: Number(f.start) || 1, end: Number(f.end) || 1 }));

    const overlapsEssential = pos1Based =>
      essentialIntervals.some(iv => pos1Based >= iv.start && pos1Based <= iv.end);

    const uniqueCutters = [];
    const nonCutters = [];
    const multiCutters = [];

    for (const name of this.COMMON_CLONING_ENZYMES) {
      const enzyme = db.get(name);
      if (!enzyme || enzyme.nicking) continue;
      const cuts = Cloning.findCuts(seq, [enzyme.name], db, { topology });
      if (cuts.length === 1) {
        const pos = cuts[0].t + 1;
        uniqueCutters.push({
          name: enzyme.name,
          recognition: enzyme.recognition,
          overhangType: enzyme.overhangType,
          overhangLength: enzyme.overhangLength,
          cutPosition: pos,
          inEssentialFeature: overlapsEssential(pos),
        });
      } else if (cuts.length === 0) {
        nonCutters.push(enzyme.name);
      } else {
        multiCutters.push({ name: enzyme.name, count: cuts.length });
      }
    }

    const typeIIsProfile = [];
    for (const name of this.GOLDEN_GATE_ENZYMES) {
      const enzyme = db.get(name);
      if (!enzyme) continue;
      const cuts = Cloning.findCuts(seq, [enzyme.name], db, { topology });
      typeIIsProfile.push({
        name: enzyme.name,
        recognition: enzyme.recognition,
        cutCount: cuts.length,
        positions: cuts.map(c => c.t + 1),
      });
    }

    // Identify MCS candidate cluster: window of <= 250 bp containing the most non-essential unique cutters
    const usableUnique = uniqueCutters
      .filter(e => !e.inEssentialFeature)
      .sort((a, b) => a.cutPosition - b.cutPosition);

    let bestCluster = [];
    for (let i = 0; i < usableUnique.length; i++) {
      const cluster = [usableUnique[i]];
      for (let j = i + 1; j < usableUnique.length; j++) {
        if (usableUnique[j].cutPosition - usableUnique[i].cutPosition <= 250) {
          cluster.push(usableUnique[j]);
        }
      }
      if (cluster.length > bestCluster.length) bestCluster = cluster;
    }

    const mcsRegion =
      bestCluster.length >= 2
        ? {
            start: bestCluster[0].cutPosition,
            end: bestCluster[bestCluster.length - 1].cutPosition,
            enzymes: bestCluster.map(e => e.name),
          }
        : null;

    return {
      length: seq.length,
      topology,
      essentialFeatures: essentialIntervals,
      uniqueCutters,
      usableUniqueCutters: usableUnique,
      nonCutters,
      multiCutters,
      typeIIsProfile,
      mcsRegion,
    };
  }

  static SEAMLESS_METHODS = Object.freeze(['nebuilder', 'gibson', 'in_fusion']);

  static _normalizeEnzymeBaseName(name) {
    if (!name || typeof name !== 'string') return null;
    return name.trim().replace(/-(?:HFv\d+|HF|v\d+)$/i, '');
  }

  /**
   * Derive a deterministic cloning strategy constraint when one or more
   * cloning-method protocols were explicitly specified (via `@` protocol
   * reference, `protocolIds`, or explicit `*ProtocolId` parameters).
   *
   * Background active lab presets (where `explicitSlots[slot]` is false) never
   * pin the strategy so AI / `auto` mode stays general-purpose.
   */
  static deriveProtocolStrategyConstraint(protocols, { hasSpacer = false, hasMutation = false } = {}) {
    if (!protocols || typeof protocols !== 'object') return null;
    const explicit = protocols.explicitSlots;
    if (!explicit || typeof explicit !== 'object') return null;
    const sources = protocols.sources || {};

    if (
      explicit.crispr &&
      protocols.crispr &&
      (hasSpacer || (!explicit.assembly && !explicit.digest && !explicit.mutagenesis))
    ) {
      const compat = protocols.crispr.compatibility || {};
      const enzymes = Array.isArray(compat.compatibleEnzymes)
        ? compat.compatibleEnzymes.map(e => this._normalizeEnzymeBaseName(e)).filter(Boolean)
        : [];
      return {
        slot: 'crispr',
        method: 'oligo_annealing',
        allowedMethods: ['oligo_annealing'],
        enzymes,
        ggEnzyme: this._normalizeEnzymeBaseName(protocols.crispr.designConstraints?.typeIIsEnzyme) || enzymes[0] || null,
        overlapLength: null,
        protocol: protocols.crispr,
        source: sources.crispr || 'explicit_param',
      };
    }

    if (
      explicit.mutagenesis &&
      protocols.mutagenesis &&
      (hasMutation || (!explicit.assembly && !explicit.digest))
    ) {
      return {
        slot: 'mutagenesis',
        method: 'mutagenesis',
        allowedMethods: ['mutagenesis'],
        enzymes: [],
        ggEnzyme: null,
        overlapLength: null,
        protocol: protocols.mutagenesis,
        source: sources.mutagenesis || 'explicit_param',
      };
    }

    if (explicit.assembly && protocols.assembly) {
      const proto = protocols.assembly;
      const compat = proto.compatibility || {};
      const dc = proto.designConstraints || {};
      const methods = Array.isArray(compat.cloningMethods)
        ? compat.cloningMethods.map(m => String(m).toLowerCase()).filter(Boolean)
        : [];
      const normalizedMethods = methods.map(m => (m === 'gateway' ? 'gateway_bp' : m));
      const primaryMethod =
        hasSpacer && normalizedMethods.includes('oligo_annealing')
          ? 'oligo_annealing'
          : normalizedMethods[0] || 'nebuilder';
      const ggEnzyme =
        this._normalizeEnzymeBaseName(dc.typeIIsEnzyme) ||
        (primaryMethod === 'golden_gate' && Array.isArray(compat.compatibleEnzymes)
          ? this._normalizeEnzymeBaseName(compat.compatibleEnzymes[0])
          : null);
      const overlapLength = Number.isFinite(Number(dc.overlapLength?.recommended))
        ? Number(dc.overlapLength.recommended)
        : null;
      return {
        slot: 'assembly',
        method: primaryMethod,
        allowedMethods: normalizedMethods.length ? normalizedMethods : [primaryMethod],
        enzymes: [],
        ggEnzyme,
        overlapLength,
        partCountRange: Array.isArray(compat.partCountRange) ? compat.partCountRange : null,
        protocol: proto,
        source: sources.assembly || 'explicit_param',
      };
    }

    if (explicit.digest && protocols.digest) {
      const proto = protocols.digest;
      const compat = proto.compatibility || {};
      const methods = Array.isArray(compat.cloningMethods)
        ? compat.cloningMethods.map(m => String(m).toLowerCase()).filter(Boolean)
        : ['restriction_insertion'];
      const primaryMethod = methods.includes('restriction_insertion')
        ? 'restriction_insertion'
        : methods[0] || 'restriction_insertion';
      const enzymes = Array.isArray(compat.compatibleEnzymes)
        ? compat.compatibleEnzymes.map(e => this._normalizeEnzymeBaseName(e)).filter(Boolean)
        : [];
      return {
        slot: 'digest',
        method: primaryMethod,
        allowedMethods: methods.length ? methods : ['restriction_insertion'],
        enzymes,
        ggEnzyme: null,
        overlapLength: null,
        protocol: proto,
        source: sources.digest || 'explicit_param',
      };
    }

    // PCR-only or transformation-only explicit protocols do not constrain the cloning method
    return null;
  }

  /**
   * ProtocolConstraintAdapter: compile all relevant designConstraints &
   * compatibility metadata from resolved commercial kit protocols into one
   * deterministic parameter bundle for solvers and verification gates.
   */
  static deriveProtocolDesignConstraints(protocols = null) {
    const pcrDC = protocols?.pcr?.designConstraints || {};
    const asmDC = protocols?.assembly?.designConstraints || {};
    const digDC = protocols?.digest?.designConstraints || {};
    const mutDC = protocols?.mutagenesis?.designConstraints || {};
    const asmCompat = protocols?.assembly?.compatibility || {};
    const digCompat = protocols?.digest?.compatibility || {};
    const mutCompat = protocols?.mutagenesis?.compatibility || {};

    const num = v => (v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);

    const tmRaw = pcrDC.tmConditions || asmDC.tmConditions || {};
    const tmConditions = {};
    if (num(tmRaw.naConcentration) !== null) tmConditions.naConcentration = num(tmRaw.naConcentration);
    if (num(tmRaw.mgConcentration) !== null) tmConditions.mgConcentration = num(tmRaw.mgConcentration);
    if (num(tmRaw.dntpConcentration) !== null) tmConditions.dntpConcentration = num(tmRaw.dntpConcentration);
    if (num(tmRaw.primerConcentration) !== null) tmConditions.primerConcentration = num(tmRaw.primerConcentration);

    const compatibleDigestEnzymes = Array.isArray(digCompat.compatibleEnzymes)
      ? [...new Set(digCompat.compatibleEnzymes.map(e => this._normalizeEnzymeBaseName(e)).filter(Boolean))]
      : [];

    const overlapMin = num(asmDC.overlapLength?.min) ?? 15;
    const overlapMax = num(asmDC.overlapLength?.max) ?? 40;
    const overlapRecommended = num(asmDC.overlapLength?.recommended) ?? 24;
    const overlapMultiPartRecommended = num(asmDC.overlapLength?.multiPartRecommended) ?? overlapRecommended;

    const maxTmDiffC =
      num(pcrDC.primer?.maxTmDiffC) ??
      num(asmDC.primer?.maxTmDiffC) ??
      num(digDC.primer?.maxTmDiffC) ??
      num(mutDC.primer?.maxTmDiffC) ??
      null;

    return {
      tmConditions: Object.keys(tmConditions).length ? tmConditions : null,
      primer: {
        targetTmC: num(pcrDC.primer?.targetTmC) ?? num(asmDC.primer?.targetTmC) ?? num(digDC.primer?.targetTmC) ?? 60.0,
        minAnnealingLength: num(pcrDC.primer?.minAnnealingLength) ?? num(asmDC.primer?.minAnnealingLength) ?? 18,
        maxAnnealingLength: num(pcrDC.primer?.maxAnnealingLength) ?? num(asmDC.primer?.maxAnnealingLength) ?? 28,
        maxTmDiffC,
        clampBases: num(digDC.primer?.clampBases) ?? num(asmDC.primer?.clampBases) ?? null,
      },
      mutagenesis: {
        primerStyle: mutDC.primerStyle || null,
        targetTmC: num(mutDC.primer?.targetTmC) ?? null,
        minAnnealingLength: num(mutDC.primer?.minAnnealingLength) ?? null,
        maxAnnealingLength: num(mutDC.primer?.maxAnnealingLength) ?? null,
        maxTmDiffC: num(mutDC.primer?.maxTmDiffC) ?? null,
        maxConstructBp: num(mutCompat.maxConstructBp) ?? null,
      },
      overlap: {
        min: Math.max(12, overlapMin),
        max: Math.max(overlapMin, Math.min(50, overlapMax)),
        recommended: overlapRecommended,
        multiPartRecommended: overlapMultiPartRecommended,
      },
      digest: {
        bufferName: digCompat.bufferName || null,
        compatibleEnzymes: compatibleDigestEnzymes,
      },
      assembly: {
        partCountRange: Array.isArray(asmCompat.partCountRange) ? asmCompat.partCountRange.map(Number) : null,
        maxConstructBp: num(asmCompat.maxConstructBp) ?? null,
      },
    };
  }

  /**
   * Pick a biologically safe 1-bp or 2-bp frame pad avoiding stop codons,
   * forbidden restriction motifs, and homopolymers while favoring neutral
   * flexible amino acids (Gly / Ser / Ala).
   */
  static chooseSmartFramePad(padBp, { beforeSeq = '', afterSeq = '', forbiddenMotifs = [] } = {}) {
    const n = Math.floor(Number(padBp) || 0);
    if (n !== 1 && n !== 2) return '';
    const bases = ['G', 'C', 'A', 'T'];
    const candidates = n === 1 ? bases : bases.flatMap(a => bases.map(b => a + b));
    const neutralAA = new Set(['G', 'A', 'S', 'T', 'V', 'L']);
    const before = String(beforeSeq || '').toUpperCase().slice(-6);
    const after = String(afterSeq || '').toUpperCase().slice(0, 6);
    const motifs = (Array.isArray(forbiddenMotifs) ? forbiddenMotifs : []).map(m => String(m || '').toUpperCase()).filter(Boolean);

    let best = null;
    for (const pad of candidates) {
      const ctx = before + pad + after;
      let score = 0;
      if (motifs.some(m => ctx.includes(m))) score += 100;
      if (/([ACGT])\1{3,}/.test(ctx)) score += 15;
      // Inspect newly formed triplet spanning the junction
      const tail = (before.slice(-((3 - n) % 3)) + pad + after).slice(0, 3);
      if (tail.length === 3) {
        const aa = this.CODON_TABLE[tail];
        if (aa === '*') score += 200;
        else if (neutralAA.has(aa)) score -= 5;
      }
      // Prefer balanced GC over AT-only
      if (pad === 'G' || pad === 'GG' || pad === 'GC') score -= 1;
      if (!best || score < best.score) best = { pad, score };
    }
    return best?.pad || (n === 1 ? 'G' : 'GG');
  }

  /**
   * Inspect vector annotations surrounding `insertionPosition` to detect
   * adjacent fusion tags (His/GST/FLAG/GFP/MBP/SUMO) and promoters/RBS.
   */
  static detectVectorFusionContext(vectorSeq, features = [], insertionPosition = 1) {
    const seq = String(vectorSeq || '').toUpperCase();
    const n = seq.length;
    if (!n || !Array.isArray(features) || !features.length) return null;
    const pos = Math.max(1, Math.min(n, Math.floor(Number(insertionPosition) || 1)));
    const tagPattern = /(?:^|[^a-z0-9])(his6?|6xhis|gst|flag|gfp|egfp|mcherry|mbp|sumo|myc|ha|strep|trx|v5|tag|lacz)(?:$|[^a-z0-9])/i;

    const nearby = { upstreamTags: [], downstreamTags: [], promoters: [] };
    for (const f of features) {
      const s = Number(f?.start);
      const e = Number(f?.end);
      if (!Number.isFinite(s) || !Number.isFinite(e)) continue;
      const label = `${f.type || ''} ${f.name || ''} ${f.qualifiers?.product || ''} ${f.qualifiers?.note || ''}`;
      if (/promoter/i.test(f.type || '') || /promoter/i.test(f.name || '')) {
        const dist = pos - e;
        if (dist >= -20 && dist <= 300) nearby.promoters.push({ name: f.name || 'promoter', start: s, end: e, distanceBp: dist });
      }
      if (tagPattern.test(label)) {
        const upDist = pos - e;
        const downDist = s - pos;
        if (upDist >= 0 && upDist <= 90) {
          nearby.upstreamTags.push({
            name: f.name || f.type,
            start: s,
            end: e,
            distanceBp: upDist,
            sequence: seq.slice(Math.max(0, s - 1), Math.min(n, e)),
          });
        } else if (downDist >= 0 && downDist <= 90) {
          nearby.downstreamTags.push({
            name: f.name || f.type,
            start: s,
            end: e,
            distanceBp: downDist,
            sequence: seq.slice(Math.max(0, s - 1), Math.min(n, e)),
          });
        }
      }
    }
    if (!nearby.upstreamTags.length && !nearby.downstreamTags.length && !nearby.promoters.length) return null;
    return nearby;
  }

  /**
   * Plan and rank cloning strategies for inserting `insert` into `vector`.
   */
  static planStrategy({
    vector,
    insert,
    partCount = 1,
    vectorPreparation = 'auto',
    goal = 'expression',
    preferredMethods = null,
    insertionSite = null,
    database = null,
    protocols = null,
    favoriteProtocolIds = null,
  } = {}) {
    const Cloning = this._getCloning();
    const db = database || Cloning.enzymeDatabase();
    const vecSeq = Cloning.cleanSequence(vector?.sequence || vector, 'Vector');
    const insSeq = Cloning.cleanSequence(insert?.sequence || insert, 'Insert');
    const vecTopology = vector?.topology || 'circular';
    const vecFeatures = vector?.features || [];
    const effectivePartCount = Number.isInteger(partCount) && partCount > 1 ? partCount : 1;
    const isMultiPart = effectivePartCount > 1;
    const forceVectorPcr = String(vectorPreparation || 'auto').toLowerCase() === 'pcr';

    const vectorProfile = this.analyzeVector(vecSeq, {
      topology: vecTopology,
      features: vecFeatures,
      database: db,
    });

    const pinned = this.deriveProtocolStrategyConstraint(protocols);
    const protoConstraints = this.deriveProtocolDesignConstraints(protocols);
    const compatEnzymeSet = new Set(protoConstraints.digest.compatibleEnzymes.map(e => e.toLowerCase()));
    const estConstructBp = vecSeq.length + insSeq.length;
    const hasExplicitPreferred = Array.isArray(preferredMethods) && preferredMethods.length > 0;
    const allow = method => !hasExplicitPreferred || preferredMethods.includes(method);
    const strategies = [];

    // 1. Classic directional double-enzyme restriction cloning
    if (allow('restriction_insertion')) {
      if (isMultiPart) {
        strategies.push({
          method: 'restriction_insertion',
          feasible: false,
          score: 0,
          enzymes: [],
          rationale: `Multi-part assembly (${effectivePartCount} fragments) requires seamless assembly (In-Fusion / NEBuilder / Gibson) or Golden Gate Type IIS assembly rather than single-insert restriction ligation.`,
        });
      } else {
      const insertSafeUnique = vectorProfile.usableUniqueCutters.filter(e => {
        const cuts = Cloning.findCuts(insSeq, [e.name], db, { topology: 'linear' });
        return cuts.length === 0;
      });

      const pairs = [];
      for (let i = 0; i < insertSafeUnique.length; i++) {
        for (let j = i + 1; j < insertSafeUnique.length; j++) {
          const e1 = insertSafeUnique[i];
          const e2 = insertSafeUnique[j];
          const dist = Math.abs(e2.cutPosition - e1.cutPosition);
          // Avoid sites too close (< 6 bp) or cutting out huge backbone (> 50% of vector)
          const minArc = Math.min(dist, vecSeq.length - dist);
          if (minArc < 6 || minArc > vecSeq.length * 0.45) continue;
          const bothSticky = e1.overhangType !== 'blunt' && e2.overhangType !== 'blunt';
          // Check directional safety (overhangs not mutually compatible)
          const d1 = Cloning.digest(vecSeq, [e1.name, e2.name], { topology: vecTopology, database: db });
          const backbone = Cloning._selectBackboneFragment(d1.fragments, 'marker');
          const selfCompat = Cloning.endsPair(backbone.rightEnd, backbone.leftEnd).compatible;
          if (selfCompat) continue;

          const compat = typeof db.assessDoubleDigestCompatibility === 'function'
            ? db.assessDoubleDigestCompatibility(e1.name, e2.name)
            : { compatible: true, warnings: [] };
          const bothInProtocolList =
            compatEnzymeSet.size > 0 &&
            compatEnzymeSet.has(e1.name.toLowerCase()) &&
            compatEnzymeSet.has(e2.name.toLowerCase());

          let score = 85;
          if (bothSticky) score += 10;
          if (minArc <= 250) score += 5; // inside compact MCS
          if (compat.compatible) score += 4;
          else score -= 12;
          if (bothInProtocolList) score += 4;
          pairs.push({
            enzymes: [e1.name, e2.name],
            positions: [e1.cutPosition, e2.cutPosition],
            stufferLength: minArc,
            directional: true,
            bothSticky,
            bufferCompatible: compat.compatible,
            buffer: compat.buffer,
            tempC: compat.tempC,
            score,
          });
        }
      }
      pairs.sort((a, b) => b.score - a.score || a.stufferLength - b.stufferLength);

      if (pairs.length > 0) {
        const top = pairs[0];
        strategies.push({
          method: 'restriction_insertion',
          feasible: true,
          score: top.score,
          enzymes: top.enzymes,
          alternateEnzymePairs: pairs.slice(1, 5).map(p => p.enzymes),
          directional: true,
          scarless: false,
          requiresDomestication: false,
          rationale: `Directional sticky-end cloning using unique vector cutters ${top.enzymes.join(' + ')} (0 internal sites in insert; ${top.stufferLength} bp excised).`,
        });
      } else {
        strategies.push({
          method: 'restriction_insertion',
          feasible: false,
          score: 0,
          enzymes: [],
          rationale:
            'No directional pair of unique vector cutters is free of internal sites in the insert; consider seamless assembly (NEBuilder/Gibson/In-Fusion) or Golden Gate with domestication.',
        });
      }
      }
    }

    // 2. Seamless homologous recombination assembly (NEBuilder HiFi / Gibson / In-Fusion / ClonExpress)
    if (this.SEAMLESS_METHODS.some(m => allow(m))) {
      let method = null;
      if (hasExplicitPreferred) {
        method = preferredMethods.find(m => this.SEAMLESS_METHODS.includes(m)) || 'nebuilder';
      } else if (pinned && this.SEAMLESS_METHODS.includes(pinned.method)) {
        method = pinned.method;
      } else {
        const asmMethods = Array.isArray(protocols?.assembly?.compatibility?.cloningMethods)
          ? protocols.assembly.compatibility.cloningMethods.map(m => String(m).toLowerCase())
          : [];
        method = asmMethods.find(m => this.SEAMLESS_METHODS.includes(m)) || 'nebuilder';
      }
      const methodLabel =
        method === 'in_fusion' ? 'In-Fusion' : method === 'gibson' ? 'Gibson' : 'NEBuilder HiFi';
      const hasNum = v => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
      const anchorPos =
        hasNum(insertionSite)
          ? Number(insertionSite)
          : vectorProfile.mcsRegion
            ? Math.round((vectorProfile.mcsRegion.start + vectorProfile.mcsRegion.end) / 2)
            : vectorProfile.usableUniqueCutters[0]?.cutPosition || 1;
      const linearizeEnzyme =
        vectorProfile.usableUniqueCutters.find(
          e => Math.abs(e.cutPosition - anchorPos) <= 150
        )?.name || null;
      const asmProto = protocols?.assembly;
      const asmSupportsSeamless =
        !asmProto?.compatibility?.cloningMethods?.length ||
        asmProto.compatibility.cloningMethods.some(m => this.SEAMLESS_METHODS.includes(String(m).toLowerCase()));
      const recOverlap =
        asmSupportsSeamless && isMultiPart && hasNum(asmProto?.designConstraints?.overlapLength?.multiPartRecommended)
          ? Number(asmProto.designConstraints.overlapLength.multiPartRecommended)
          : asmSupportsSeamless && hasNum(asmProto?.designConstraints?.overlapLength?.recommended)
            ? Number(asmProto.designConstraints.overlapLength.recommended)
            : method === 'in_fusion'
              ? isMultiPart
                ? 20
                : 15
              : 24;
      const effectiveLinearizeEnzyme = forceVectorPcr ? null : linearizeEnzyme;
      const shortInsertPenalty = insSeq.length < 200 ? 15 : 0;
      const exceedsMaxBp =
        Number.isFinite(protoConstraints.assembly.maxConstructBp) &&
        estConstructBp > protoConstraints.assembly.maxConstructBp;
      const maxPartCount =
        Array.isArray(protoConstraints.assembly.partCountRange) && protoConstraints.assembly.partCountRange.length >= 2
          ? Number(protoConstraints.assembly.partCountRange[1])
          : null;
      const exceedsPartCount = Number.isFinite(maxPartCount) && effectivePartCount > maxPartCount;
      const score = 92 - shortInsertPenalty - (exceedsMaxBp ? 12 : 0) - (exceedsPartCount ? 20 : 0);
      const limitWarnings = [];
      if (exceedsMaxBp) {
        limitWarnings.push(
          `Estimated construct (${estConstructBp} bp) exceeds ${asmProto?.name || methodLabel} recommended limit (${protoConstraints.assembly.maxConstructBp} bp).`
        );
      }
      if (exceedsPartCount) {
        limitWarnings.push(
          `Part count (${effectivePartCount}) exceeds ${asmProto?.name || methodLabel} recommended maximum (${maxPartCount} insert parts).`
        );
      }
      strategies.push({
        method,
        compatibleSeamlessMethods: [...this.SEAMLESS_METHODS],
        feasible: true,
        score,
        insertionPosition: anchorPos,
        linearizationEnzyme: effectiveLinearizeEnzyme,
        linearizationMode: effectiveLinearizeEnzyme ? 'single_digest' : 'inverse_pcr',
        overlapLength: recOverlap,
        directional: true,
        scarless: true,
        requiresDomestication: false,
        ...(limitWarnings.length ? { protocolLimitWarning: limitWarnings.join(' ') } : {}),
        rationale:
          `Scarless directional ${methodLabel} seamless assembly at vector position ${anchorPos} (${recOverlap} bp overlaps` +
          (isMultiPart ? `, ${effectivePartCount} parts` : '') +
          ')' +
          (effectiveLinearizeEnzyme
            ? ` (linearize vector with unique cutter ${effectiveLinearizeEnzyme}).`
            : ' (linearize vector by inverse PCR).'),
      });
    }

    // 3. Golden Gate / Type IIS scarless assembly
    if (allow('golden_gate')) {
      const preferredGgEnzyme = pinned?.method === 'golden_gate' ? pinned.ggEnzyme : null;
      const ggCandidates = [];
      for (const item of vectorProfile.typeIIsProfile) {
        const insertCuts = Cloning.findCuts(insSeq, [item.name], db, { topology: 'linear' });
        const vecCuts = item.cutCount;
        const needsDomestication = insertCuts.length > 0;
        const feasible = vecCuts === 2 || vecCuts === 0;
        const isPreferredEnzyme = Boolean(
          preferredGgEnzyme && item.name.toLowerCase() === preferredGgEnzyme.toLowerCase()
        );
        if (!feasible && insertCuts.length > 3 && !isPreferredEnzyme) continue;
        const geom = Cloning.resolveTypeIIsGeometry(item.name, db);
        const overhangs = Cloning.getHighFidelityOverhangs(geom.overhangLen, effectivePartCount + 1);
        let score = 88;
        if (vecCuts === 2) score += 6; // ready-made Golden Gate acceptor
        else if (vecCuts > 2) score -= 25;
        if (needsDomestication) score -= Math.min(18, insertCuts.length * 6);
        ggCandidates.push({
          enzyme: item.name,
          vectorSites: vecCuts,
          insertInternalSites: insertCuts.length,
          needsDomestication,
          overhangs,
          overhangLength: geom.overhangLen,
          spacerLength: geom.spacerLen,
          score,
          isPreferredEnzyme,
        });
      }
      ggCandidates.sort((a, b) => {
        if (a.isPreferredEnzyme !== b.isPreferredEnzyme) return a.isPreferredEnzyme ? -1 : 1;
        return b.score - a.score;
      });
      if (ggCandidates.length > 0) {
        const bestGG = ggCandidates[0];
        strategies.push({
          method: 'golden_gate',
          feasible: bestGG.vectorSites <= 2,
          score: bestGG.score,
          enzyme: bestGG.enzyme,
          overhangs: bestGG.overhangs,
          requiresDomestication: bestGG.needsDomestication,
          insertInternalSites: bestGG.insertInternalSites,
          directional: true,
          scarless: true,
          rationale:
            `Golden Gate (${bestGG.enzyme}) using high-fidelity overhangs ${bestGG.overhangs.join('/')}` +
            (bestGG.needsDomestication
              ? ` (requires synonymous domestication of ${bestGG.insertInternalSites} internal ${bestGG.enzyme} site(s) in insert).`
              : ' (0 internal sites in insert).'),
        });
      }
    }

    // 4. Gateway BP / LR recombination (evaluated when requested or pinned by protocol)
    for (const gwMethod of ['gateway_bp', 'gateway_lr']) {
      const requested =
        (hasExplicitPreferred && preferredMethods.includes(gwMethod)) || pinned?.method === gwMethod;
      if (!requested) continue;
      const isBp = gwMethod === 'gateway_bp';
      const hasAtt = isBp
        ? /ACAAGTTTGTACAAAAAAGCTGAAC/i.test(vecSeq) || /attP1/i.test(vecFeatures.map(f => f.name || '').join(' '))
        : /ACAAGTTTGTACAAAAAAGCAGGCT/i.test(vecSeq) || /attR1/i.test(vecFeatures.map(f => f.name || '').join(' '));
      strategies.push({
        method: gwMethod,
        feasible: hasAtt,
        score: hasAtt ? 90 : 0,
        directional: true,
        scarless: false,
        requiresDomestication: false,
        rationale: hasAtt
          ? `Directional Gateway ${isBp ? 'BP (attB × attP)' : 'LR (attL × attR)'} site-specific recombination.`
          : `Vector lacks required Gateway ${isBp ? 'attP1/attP2 (pDONR)' : 'attR1/attR2 (pDEST)'} recombination sites.`,
      });
    }

    // Annotate strategies with matched commercial protocols & lab-favorite bonus
    const favSet = new Set(Array.isArray(favoriteProtocolIds) ? favoriteProtocolIds : []);
    if (protocols && typeof protocols === 'object') {
      const asmMethods = Array.isArray(protocols.assembly?.compatibility?.cloningMethods)
        ? protocols.assembly.compatibility.cloningMethods.map(m => String(m).toLowerCase())
        : [];
      for (const s of strategies) {
        let matched = null;
        if (s.method === 'restriction_insertion') {
          matched = protocols.digest || null;
        } else if (s.method === 'golden_gate') {
          matched = asmMethods.includes('golden_gate') ? protocols.assembly : null;
        } else if (this.SEAMLESS_METHODS.includes(s.method)) {
          matched =
            !asmMethods.length || asmMethods.some(m => this.SEAMLESS_METHODS.includes(m))
              ? protocols.assembly || null
              : null;
        } else if (s.method === 'gateway_bp' || s.method === 'gateway_lr') {
          matched =
            asmMethods.includes(s.method) || asmMethods.includes('gateway') ? protocols.assembly : null;
        }

        if (matched) {
          s.matchedProtocol = {
            id: matched.id,
            name: matched.name,
            vendor: matched.vendor,
            catalogNumber: matched.catalogNumber || '',
            favorite: favSet.has(matched.id),
          };
          if (favSet.has(matched.id)) {
            s.score += 4;
          }
        }
      }
    }

    // Apply explicit protocol pinning (from `@` references, `protocolIds`, or explicit `*ProtocolId`)
    let pinnedStrategy = null;
    let pinnedProtocolWarning = null;
    if (pinned) {
      pinnedStrategy =
        strategies.find(s => s.method === pinned.method) ||
        strategies.find(s => pinned.allowedMethods.includes(s.method)) ||
        null;
      if (pinnedStrategy) {
        pinnedStrategy.pinnedByProtocol = {
          id: pinned.protocol.id,
          name: pinned.protocol.name,
          category: pinned.protocol.category,
          source: pinned.source,
        };
        if (!pinnedStrategy.feasible) {
          pinnedProtocolWarning = `Referenced protocol "${pinned.protocol.name}" (${pinned.method}) is infeasible for this vector/insert: ${pinnedStrategy.rationale}`;
        }
      }
    }

    strategies.sort((a, b) => {
      const aPinnedFeasible = Boolean(a.pinnedByProtocol && a.feasible);
      const bPinnedFeasible = Boolean(b.pinnedByProtocol && b.feasible);
      if (aPinnedFeasible !== bPinnedFeasible) return aPinnedFeasible ? -1 : 1;
      return b.feasible === a.feasible ? b.score - a.score : b.feasible ? 1 : -1;
    });
    const recommended = strategies.find(s => s.feasible) || strategies[0] || null;
    const strategySelectionMode = pinned
      ? 'protocol_pinned'
      : hasExplicitPreferred
        ? 'explicit_method'
        : 'auto_ranked';

    return {
      success: Boolean(recommended?.feasible),
      goal,
      ...(isMultiPart ? { partCount: effectivePartCount } : {}),
      strategySelectionMode,
      pinnedProtocol: pinned
        ? {
            id: pinned.protocol.id,
            name: pinned.protocol.name,
            category: pinned.protocol.category,
            method: pinned.method,
            source: pinned.source,
            ggEnzyme: pinned.ggEnzyme || null,
            overlapLength: pinned.overlapLength || null,
            feasible: pinnedStrategy ? Boolean(pinnedStrategy.feasible) : null,
            warning: pinnedProtocolWarning,
          }
        : null,
      recommended,
      strategies,
      vectorProfile: {
        length: vectorProfile.length,
        topology: vectorProfile.topology,
        uniqueCutterCount: vectorProfile.uniqueCutters.length,
        usableUniqueCutters: vectorProfile.usableUniqueCutters.map(e => e.name),
        mcsRegion: vectorProfile.mcsRegion,
        essentialFeatures: vectorProfile.essentialFeatures,
      },
      insertProfile: {
        length: insSeq.length,
        gcContent: Number((((insSeq.match(/[GC]/g) || []).length / Math.max(1, insSeq.length)) * 100).toFixed(1)),
      },
    };
  }

  /**
   * Eliminate unwanted internal restriction sites from a coding sequence via
   * minimal synonymous codon substitutions (preserving 100% identical protein).
   * When `cdsFeatures` is provided, mutations are constrained strictly to codons
   * within each annotated CDS using that CDS's own coordinates and strand, and
   * every annotated CDS's protein translation is verified unchanged.
   */
  static domesticateSequence(
    sequence,
    enzymeNames,
    { host = 'ecoli', frame = 0, cdsFeatures = null, database = null } = {}
  ) {
    const Cloning = this._getCloning();
    const db = database || Cloning.enzymeDatabase();
    const enzymes = (Array.isArray(enzymeNames) ? enzymeNames : [enzymeNames]).filter(Boolean);
    if (!enzymes.length) throw new Error('At least one enzyme name is required for domestication.');

    const original = Cloning.cleanSequence(sequence, 'Coding sequence');
    const prefs = this.HOST_CODON_PREFERENCE[String(host || 'ecoli').toLowerCase()] || this.HOST_CODON_PREFERENCE.ecoli;

    if (Array.isArray(cdsFeatures)) {
      const normalizedCds = cdsFeatures
        .filter(f => Number.isFinite(Number(f?.start)) && Number.isFinite(Number(f?.end)))
        .map((f, idx) => {
          const start0 = Math.max(0, Math.floor(Number(f.start)) - 1);
          const end0 = Math.min(original.length, Math.floor(Number(f.end)));
          const strand = f.strand === -1 || f.strand === '-' ? -1 : 1;
          const slice = original.slice(start0, end0);
          const coding = strand === -1 ? Cloning.reverseComplement(slice) : slice;
          return {
            name: f.name || `CDS_${idx + 1}`,
            start0,
            end0,
            strand,
            originalProtein: this.translateDNA(coding, 0),
          };
        })
        .filter(c => c.end0 - c.start0 >= 3);

      const allProteinsPreserved = candidate =>
        normalizedCds.every(c => {
          const slice = candidate.slice(c.start0, c.end0);
          const coding = c.strand === -1 ? Cloning.reverseComplement(slice) : slice;
          return this.translateDNA(coding, 0) === c.originalProtein;
        });

      let current = original;
      const mutations = [];
      const maxPasses = 50;

      if (normalizedCds.length > 0) {
        for (let pass = 0; pass < maxPasses; pass++) {
          const cuts = Cloning.findCuts(current, enzymes, db, { topology: 'linear' });
          if (cuts.length === 0) break;

          const targetCut = cuts[0];
          const enzymeObj = Cloning.resolveEnzyme(targetCut.enzyme, db);
          const siteStart = targetCut.siteIndex;
          const siteEnd = siteStart + enzymeObj.recognition.length;
          let applied = false;

          for (const cds of normalizedCds) {
            if (cds.end0 <= siteStart || cds.start0 >= siteEnd) continue;
            const codonCount = Math.floor((cds.end0 - cds.start0) / 3);

            for (let codonIdx = 0; codonIdx < codonCount && !applied; codonIdx++) {
              const ntStart =
                cds.strand === 1 ? cds.start0 + codonIdx * 3 : cds.end0 - (codonIdx + 1) * 3;
              const ntEnd = ntStart + 3;
              if (ntStart < cds.start0 || ntEnd > cds.end0) continue;
              if (ntEnd <= siteStart || ntStart >= siteEnd) continue;

              const genomicSlice = current.slice(ntStart, ntEnd);
              const oldCodon = cds.strand === -1 ? Cloning.reverseComplement(genomicSlice) : genomicSlice;
              const aa = this.CODON_TABLE[oldCodon];
              if (!aa) continue;
              const synonyms = (prefs[aa] || []).filter(c => c !== oldCodon);

              for (const newCodon of synonyms) {
                const replacement = cds.strand === -1 ? Cloning.reverseComplement(newCodon) : newCodon;
                const candidate = current.slice(0, ntStart) + replacement + current.slice(ntEnd);
                const nextCuts = Cloning.findCuts(candidate, enzymes, db, { topology: 'linear' });
                if (nextCuts.length < cuts.length && allProteinsPreserved(candidate)) {
                  current = candidate;
                  mutations.push({
                    cdsName: cds.name,
                    enzyme: enzymeObj.name,
                    codonIndex: codonIdx + 1,
                    position: ntStart + 1,
                    oldCodon,
                    newCodon,
                    aminoAcid: aa,
                  });
                  applied = true;
                  break;
                }
              }
            }
            if (applied) break;
          }

          if (!applied) break;
        }
      }

      const remainingCuts = Cloning.findCuts(current, enzymes, db, { topology: 'linear' });
      const proteinPreserved = allProteinsPreserved(current);

      return {
        success: remainingCuts.length === 0 && proteinPreserved,
        originalSequence: original,
        domesticatedSequence: current,
        enzymes,
        host,
        frame,
        mutations,
        mutationCount: mutations.length,
        remainingSiteCount: remainingCuts.length,
        proteinPreserved,
        proteinLength: normalizedCds.reduce((sum, c) => sum + c.originalProtein.length, 0),
      };
    }

    const originalProtein = this.translateDNA(original, frame);

    let current = original;
    const mutations = [];
    const maxPasses = 50;

    for (let pass = 0; pass < maxPasses; pass++) {
      const cuts = Cloning.findCuts(current, enzymes, db, { topology: 'linear' });
      if (cuts.length === 0) break;

      const targetCut = cuts[0];
      const enzymeObj = Cloning.resolveEnzyme(targetCut.enzyme, db);
      const siteStart = targetCut.siteIndex;
      const siteEnd = siteStart + enzymeObj.recognition.length; // exclusive

      // Enumerate all codons overlapping [siteStart, siteEnd)
      const firstCodonIndex = Math.max(0, Math.floor((siteStart - frame) / 3));
      const lastCodonIndex = Math.floor((siteEnd - 1 - frame) / 3);
      let applied = false;

      for (let codonIdx = firstCodonIndex; codonIdx <= lastCodonIndex && !applied; codonIdx++) {
        const ntStart = frame + codonIdx * 3;
        if (ntStart < 0 || ntStart + 3 > current.length) continue;
        const oldCodon = current.slice(ntStart, ntStart + 3);
        const aa = this.CODON_TABLE[oldCodon];
        if (!aa) continue;
        const synonyms = (prefs[aa] || []).filter(c => c !== oldCodon);

        for (const newCodon of synonyms) {
          const candidate = current.slice(0, ntStart) + newCodon + current.slice(ntStart + 3);
          const nextCuts = Cloning.findCuts(candidate, enzymes, db, { topology: 'linear' });
          // Accept only if total forbidden site count strictly decreases (never introduces a new site!)
          if (nextCuts.length < cuts.length) {
            current = candidate;
            mutations.push({
              enzyme: enzymeObj.name,
              codonIndex: codonIdx + 1,
              position: ntStart + 1,
              oldCodon,
              newCodon,
              aminoAcid: aa,
            });
            applied = true;
            break;
          }
        }
      }

      if (!applied) break;
    }

    const remainingCuts = Cloning.findCuts(current, enzymes, db, { topology: 'linear' });
    const finalProtein = this.translateDNA(current, frame);

    return {
      success: remainingCuts.length === 0 && finalProtein === originalProtein,
      originalSequence: original,
      domesticatedSequence: current,
      enzymes,
      host,
      frame,
      mutations,
      mutationCount: mutations.length,
      remainingSiteCount: remainingCuts.length,
      proteinPreserved: finalProtein === originalProtein,
      proteinLength: finalProtein.length,
    };
  }

  /**
   * Verify ORF translation continuity & exact protein match inside a construct.
   * Detects premature stop codons and frame shifts (returning exact 1-bp / 2-bp
   * pad recommendations when a fusion reading frame is offset).
   */
  static verifyTranslationFrame(constructSeq, options = {}) {
    const seq = String(constructSeq || '').toUpperCase().replace(/[^ACGT]/g, '');
    const expectedProtein = options.expectedProtein
      ? String(options.expectedProtein).toUpperCase().replace(/\*+$/, '')
      : null;
    const strand = options.strand === -1 || options.strand === '-' ? -1 : 1;
    const Cloning = this._getCloning();

    const start1 = Number.isFinite(Number(options.cdsStart)) ? Number(options.cdsStart) : 1;
    const end1 = Number.isFinite(Number(options.cdsEnd)) ? Number(options.cdsEnd) : seq.length;
    const circular = options.circular === true || end1 > seq.length;
    let region = circular
      ? Cloning._sliceSequence(seq, Math.max(0, start1 - 1), end1, true)
      : seq.slice(Math.max(0, start1 - 1), Math.min(seq.length, end1));
    if (strand === -1) region = Cloning.reverseComplement(region);

    const frame0 = this.translateDNA(region, 0);
    const trimmed0 = frame0.replace(/\*$/, '');
    const internalStopIdx = trimmed0.indexOf('*');
    const hasPrematureStop = internalStopIdx !== -1;

    const matchesExpected = expectedProtein ? trimmed0.includes(expectedProtein) : !hasPrematureStop;
    let detectedFrameOffset = 0;
    let suggestedPadBp = 0;

    if (expectedProtein && !matchesExpected) {
      // Check if expectedProtein appears in frame +1 or +2 (classic junction frameshift!)
      for (const offset of [1, 2]) {
        const alt = this.translateDNA(region, offset).replace(/\*$/, '');
        if (alt.includes(expectedProtein)) {
          detectedFrameOffset = offset;
          // To bring frame +1 into frame 0, insert 2 bp (1+2=3); for frame +2, insert 1 bp (2+1=3)
          suggestedPadBp = (3 - offset) % 3;
          break;
        }
      }
    }

    return {
      valid: !hasPrematureStop && matchesExpected,
      cdsLength: region.length,
      lengthMod3: region.length % 3,
      translatedLength: frame0.length,
      translatedPreview: frame0.slice(0, 80),
      startsWithMet: frame0.startsWith('M'),
      endsWithStop: frame0.endsWith('*'),
      hasPrematureStop,
      prematureStopCodonIndex: hasPrematureStop ? internalStopIdx + 1 : null,
      matchesExpectedProtein: expectedProtein ? matchesExpected : null,
      detectedFrameOffset,
      suggestedPadBp,
    };
  }

  /**
   * Resolve an amino-acid mutation shorthand (e.g. "K42A", "M1V", "D105*")
   * against a CDS interval to exact 1-based nucleotide coordinates and host-preferred codon.
   *
   * When `cdsStart`/`cdsEnd` are omitted and `features` are provided, automatically
   * locates the annotated CDS matching `geneName` (or uniquely matching the residue
   * at `codonNum`).
   */
  static resolveAminoAcidMutation(
    sequence,
    { aaMutation, cdsStart = null, cdsEnd = null, strand = null, features = null, geneName = null, host = 'ecoli' } = {}
  ) {
    const match = /^\s*([A-Z*])(\d+)([A-Z*])\s*$/i.exec(String(aaMutation || ''));
    if (!match) {
      throw new Error(`Invalid amino-acid mutation "${aaMutation}". Expected format like "K42A" or "D105*".`);
    }
    const expectedFrom = match[1].toUpperCase();
    const codonNum = Number(match[2]);
    const targetTo = match[3].toUpperCase();
    if (!Number.isSafeInteger(codonNum) || codonNum < 1) {
      throw new Error(`Invalid codon index in "${aaMutation}".`);
    }

    const Cloning = this._getCloning();
    const seq = Cloning.cleanSequence(sequence, 'Template');

    let resolvedStart = Number.isFinite(Number(cdsStart)) && Number(cdsStart) >= 1 ? Math.floor(Number(cdsStart)) : null;
    let resolvedEnd = Number.isFinite(Number(cdsEnd)) && Number(cdsEnd) >= 1 ? Math.floor(Number(cdsEnd)) : null;
    let resolvedStrand = strand === -1 || strand === '-' ? -1 : strand === 1 || strand === '+' ? 1 : null;
    let resolvedCdsName = geneName || null;

    if ((resolvedStart === null || resolvedEnd === null) && Array.isArray(features) && features.length > 0) {
      const cdsFeatures = features
        .filter(f => String(f?.type || '').toUpperCase() === 'CDS' && !(f?.qualifiers && Object.prototype.hasOwnProperty.call(f.qualifiers, 'pseudo')))
        .map((f, idx) => ({
          name: f.name || f.qualifiers?.gene || f.qualifiers?.locus_tag || `CDS_${idx + 1}`,
          start: Math.max(1, Math.floor(Number(f.start) || 1)),
          end: Math.min(seq.length, Math.floor(Number(f.end) || seq.length)),
          strand: f.strand === -1 || f.strand === '-' ? -1 : 1,
        }))
        .filter(f => f.end - f.start + 1 >= codonNum * 3);

      const namedPool = geneName
        ? cdsFeatures.filter(f => f.name.toLowerCase() === String(geneName).trim().toLowerCase())
        : cdsFeatures;
      const searchPool = namedPool.length ? namedPool : cdsFeatures;

      const matchedCds = searchPool.filter(f => {
        const raw = seq.slice(f.start - 1, f.end);
        const coding = f.strand === -1 ? Cloning.reverseComplement(raw) : raw;
        const codon = coding.slice((codonNum - 1) * 3, codonNum * 3);
        return this.CODON_TABLE[codon] === expectedFrom;
      });

      if (matchedCds.length === 1) {
        resolvedStart = matchedCds[0].start;
        resolvedEnd = matchedCds[0].end;
        resolvedStrand = matchedCds[0].strand;
        resolvedCdsName = matchedCds[0].name;
      } else if (matchedCds.length > 1) {
        throw new Error(
          `Ambiguous mutation "${aaMutation}": multiple annotated CDS features match ${expectedFrom}${codonNum} (${matchedCds.map(c => c.name).join(', ')}). Specify geneName or cdsStart/cdsEnd.`
        );
      } else if (namedPool.length === 1) {
        resolvedStart = namedPool[0].start;
        resolvedEnd = namedPool[0].end;
        resolvedStrand = namedPool[0].strand;
        resolvedCdsName = namedPool[0].name;
      }
    }

    const s1 = Math.max(1, resolvedStart || 1);
    const e1 = Math.min(seq.length, resolvedEnd || seq.length);
    const isRev = resolvedStrand === -1;
    const cds = isRev ? Cloning.reverseComplement(seq.slice(s1 - 1, e1)) : seq.slice(s1 - 1, e1);

    const codonOffset0 = (codonNum - 1) * 3;
    if (codonOffset0 + 3 > cds.length) {
      throw new Error(`Codon ${codonNum} exceeds CDS length (${Math.floor(cds.length / 3)} codons).`);
    }
    const oldCodon = cds.slice(codonOffset0, codonOffset0 + 3);
    const actualFrom = this.CODON_TABLE[oldCodon];
    if (actualFrom !== expectedFrom) {
      throw new Error(
        `Residue mismatch at codon ${codonNum}: expected ${expectedFrom}, found ${actualFrom} (${oldCodon}).`
      );
    }

    const prefs = this.HOST_CODON_PREFERENCE[String(host || 'ecoli').toLowerCase()] || this.HOST_CODON_PREFERENCE.ecoli;
    const candidates = (prefs[targetTo] || []).filter(c => c !== oldCodon);
    if (!candidates.length) {
      throw new Error(`No replacement codon available for amino acid "${targetTo}".`);
    }
    // Prefer minimal Hamming distance to oldCodon among top preferred codons to maximize primer stability
    const hamming = (a, b) => (a[0] !== b[0] ? 1 : 0) + (a[1] !== b[1] ? 1 : 0) + (a[2] !== b[2] ? 1 : 0);
    const newCodon = candidates.slice().sort((a, b) => hamming(oldCodon, a) - hamming(oldCodon, b))[0];

    const genomicPos1 = isRev ? e1 - (codonOffset0 + 2) : s1 + codonOffset0;
    const genomicReplacement = isRev ? Cloning.reverseComplement(newCodon) : newCodon;

    return {
      aaMutation: `${expectedFrom}${codonNum}${targetTo}`,
      ...(resolvedCdsName ? { cdsName: resolvedCdsName } : {}),
      cdsStart: s1,
      cdsEnd: e1,
      codonIndex: codonNum,
      oldCodon,
      newCodon,
      fromAA: expectedFrom,
      toAA: targetTo,
      position: genomicPos1,
      length: 3,
      replacement: genomicReplacement,
      strand: isRev ? -1 : 1,
    };
  }

  /**
   * Enumerate all synonymous replacement codon candidates for an amino-acid
   * mutation and detect whether any candidate creates or eliminates a common
   * diagnostic restriction site (silent screening site optimization).
   */
  static resolveAminoAcidMutationCandidates(
    sequence,
    { aaMutation, cdsStart = null, cdsEnd = null, strand = null, features = null, geneName = null, host = 'ecoli', database = null } = {}
  ) {
    const base = this.resolveAminoAcidMutation(sequence, {
      aaMutation,
      cdsStart,
      cdsEnd,
      strand,
      features,
      geneName,
      host,
    });
    const Cloning = this._getCloning();
    const db = database || Cloning.enzymeDatabase();
    const seq = Cloning.cleanSequence(sequence, 'Template');
    const prefs = this.HOST_CODON_PREFERENCE[String(host || 'ecoli').toLowerCase()] || this.HOST_CODON_PREFERENCE.ecoli;
    const synonyms = (prefs[base.toAA] || []).filter(c => c !== base.oldCodon);
    const isRev = base.strand === -1;
    const pos0 = base.position - 1;
    const hamming = (a, b) => (a[0] !== b[0] ? 1 : 0) + (a[1] !== b[1] ? 1 : 0) + (a[2] !== b[2] ? 1 : 0);

    // Baseline cut counts for common cloning enzymes
    const baseCuts = new Map();
    for (const enzName of this.COMMON_CLONING_ENZYMES) {
      if (!db.get(enzName)) continue;
      baseCuts.set(enzName, Cloning.findCuts(seq, [enzName], db, { topology: 'circular' }).length);
    }

    const ranked = synonyms.map((codon, prefRank) => {
      const genomicReplacement = isRev ? Cloning.reverseComplement(codon) : codon;
      const mutantSeq = seq.slice(0, pos0) + genomicReplacement + seq.slice(pos0 + 3);
      let screeningSite = null;
      for (const [enzName, beforeCount] of baseCuts.entries()) {
        const afterCount = Cloning.findCuts(mutantSeq, [enzName], db, { topology: 'circular' }).length;
        if (afterCount !== beforeCount && afterCount <= 3 && beforeCount <= 3) {
          screeningSite = {
            enzyme: enzName,
            change: afterCount > beforeCount ? 'gained' : 'lost',
            beforeCount,
            afterCount,
          };
          break;
        }
      }
      const dist = hamming(base.oldCodon, codon);
      return {
        ...base,
        newCodon: codon,
        replacement: genomicReplacement,
        hammingDistance: dist,
        codonPreferenceRank: prefRank,
        screeningSite,
      };
    });

    ranked.sort((a, b) => {
      const aScreen = a.screeningSite ? 0 : 1;
      const bScreen = b.screeningSite ? 0 : 1;
      if (aScreen !== bScreen) return aScreen - bScreen;
      return a.hammingDistance - b.hammingDistance || a.codonPreferenceRank - b.codonPreferenceRank;
    });
    return ranked;
  }

  /**
   * Design wet-lab verification primers for a recombinant construct:
   *  1) Colony PCR screening pairs (junction-specific + flanking full-insert pair)
   *     independently simulated on both construct and empty vector.
   *  2) Sanger sequencing walk primers covering both junctions and full insert length.
   */
  static designVerificationPrimers(
    constructSeq,
    {
      insertStart = null,
      insertEnd = null,
      topology = 'circular',
      emptyVectorSeq = null,
      targetTm = 60.0,
      readLength = 600,
    } = {}
  ) {
    const Cloning = this._getCloning();
    const Designer =
      typeof window !== 'undefined' && window.PrimerDesigner
        ? window.PrimerDesigner
        : require('../PrimerDesigner');

    const seq = Cloning.cleanSequence(constructSeq, 'Construct');
    const n = seq.length;
    const circular = topology === 'circular';
    const insStart = Number.isFinite(Number(insertStart)) ? Number(insertStart) : 1;
    const insEnd = Number.isFinite(Number(insertEnd)) ? Number(insertEnd) : Math.min(n, insStart + 400);
    const insLen = Math.max(1, insEnd - insStart + 1);

    // Pick best single primer in a local window on either '+' or '-' strand
    const pickBestPrimerInWindow = (winStart0, winLen, strand = '+') => {
      const slice = Cloning._sliceSequence(seq, winStart0, winStart0 + winLen, circular);
      const orient = strand === '-' ? Cloning.reverseComplement(slice) : slice;
      let best = null;
      for (let i = 0; i <= orient.length - 18; i += 2) {
        for (const len of [20, 22, 18, 24]) {
          if (i + len > orient.length) continue;
          const oligo = orient.slice(i, i + len);
          if (oligo.includes('N')) continue;
          const tm = Designer.calculateTm(oligo);
          const gc = ((oligo.match(/[GC]/g) || []).length / len) * 100;
          if (gc < 35 || gc > 65) continue;
          const hp = Designer.calculateHairpin(oligo);
          const sd = Designer.calculateDimer(oligo, oligo);
          const reps = Designer.findRepeats(oligo);
          let penalty = Math.abs(tm - targetTm);
          if (hp?.flagged) penalty += hp.involves3Prime ? 8 : 3;
          if (sd?.flagged) penalty += sd.involves3Prime ? 8 : 3;
          if (reps.longestRun.length > 4) penalty += 2.5;
          if (!/[GC]$/.test(oligo)) penalty += 1.0;

          const start0 =
            strand === '+'
              ? (((winStart0 + i) % n) + n) % n
              : (((winStart0 + winLen - i - len) % n) + n) % n;
          if (!best || penalty < best.penalty) {
            best = {
              sequence: oligo,
              length: len,
              tm: Number(tm.toFixed(2)),
              gcContent: Number(gc.toFixed(1)),
              strand,
              position: start0 + 1,
              penalty: Number(penalty.toFixed(2)),
            };
          }
        }
      }
      return best;
    };

    // 1. Colony PCR primers:
    //    - Upstream vector forward primer (120–260 bp upstream of insertStart)
    //    - Internal insert reverse primer (180–450 bp inside insert, directional junction screen!)
    //    - Downstream vector reverse primer (120–260 bp downstream of insertEnd, full insert screen!)
    const upFwd = pickBestPrimerInWindow(insStart - 1 - 240, 140, '+');
    const internalRev =
      insLen >= 120
        ? pickBestPrimerInWindow(insStart - 1 + Math.min(insLen - 40, 220), Math.min(180, Math.max(40, insLen - 80)), '-')
        : null;
    const downRev = pickBestPrimerInWindow(insEnd + 80, 140, '-');

    const simulatePair = (fwd, rev, label) => {
      if (!fwd || !rev) return null;
      let constructBandBp = null;
      let emptyVectorBandBp = null;
      try {
        const pcrConstruct = Cloning.pcr(
          { forward: fwd.sequence, reverse: rev.sequence },
          { sequence: seq, topology, chromosome: 'construct' }
        );
        constructBandBp = pcrConstruct.sequence.length;
      } catch {
        constructBandBp = null;
      }
      if (emptyVectorSeq) {
        try {
          const pcrEmpty = Cloning.pcr(
            { forward: fwd.sequence, reverse: rev.sequence },
            { sequence: emptyVectorSeq, topology, chromosome: 'empty_vector' }
          );
          emptyVectorBandBp = pcrEmpty.sequence.length;
        } catch {
          emptyVectorBandBp = 0; // No band on empty vector (ideal for junction colony PCR!)
        }
      }
      const heteroDimer = Designer.calculateDimer(fwd.sequence, rev.sequence);
      return {
        label,
        forward: fwd,
        reverse: rev,
        tmDifference: Number(Math.abs(fwd.tm - rev.tm).toFixed(2)),
        recommendedTa: Number((Math.min(fwd.tm, rev.tm) - 3).toFixed(1)),
        heteroDimerFlagged: Boolean(heteroDimer?.flagged),
        expectedConstructBandBp: constructBandBp,
        expectedEmptyVectorBandBp: emptyVectorBandBp,
      };
    };

    const colonyPcrPairs = [
      simulatePair(upFwd, internalRev, 'Junction Colony PCR (Vector-F + Insert-R)'),
      simulatePair(upFwd, downRev, 'Flanking Colony PCR (Vector-F + Vector-R)'),
    ].filter(p => p && p.expectedConstructBandBp !== null);

    // 2. Sanger sequencing walk primers covering [insStart - 80, insEnd + 80]
    const sangerPrimers = [];
    const step = Math.max(350, Math.min(750, Number(readLength) || 600) - 100);
    if (upFwd) {
      sangerPrimers.push({ name: 'Seq_5p_Junction_F', ...upFwd, coversFrom: insStart - 100, coversTo: Math.min(insEnd + 80, insStart + readLength) });
    }
    for (let pos = insStart + step; pos < insEnd - 150; pos += step) {
      const p = pickBestPrimerInWindow(pos - 60, 100, '+');
      if (p) {
        sangerPrimers.push({
          name: `Seq_Walk_${sangerPrimers.length + 1}_F`,
          ...p,
          coversFrom: pos,
          coversTo: Math.min(insEnd + 80, pos + readLength),
        });
      }
    }
    if (downRev) {
      sangerPrimers.push({ name: 'Seq_3p_Junction_R', ...downRev, coversFrom: Math.max(insStart - 80, insEnd - readLength), coversTo: insEnd + 100 });
    }

    return {
      success: colonyPcrPairs.length > 0 || sangerPrimers.length > 0,
      insertInterval: { start: insStart, end: insEnd, length: insLen },
      colonyPcrPairs,
      sangerPrimers,
    };
  }
}

if (typeof window !== 'undefined') window.CloningStrategyPlanner = CloningStrategyPlanner;
if (typeof module !== 'undefined' && module.exports) module.exports = CloningStrategyPlanner;

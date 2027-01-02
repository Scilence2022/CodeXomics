/**
 * PrimerDesigner.js
 * Core engine for primer design, property calculation, and binding site analysis.
 * This class provides static utility methods used by both ChatBox and MCP server integrations.
 */

const IUPAC_COMPLEMENT = {
  A: 'T',
  T: 'A',
  G: 'C',
  C: 'G',
  R: 'Y',
  Y: 'R',
  M: 'K',
  K: 'M',
  S: 'S',
  W: 'W',
  B: 'V',
  D: 'H',
  H: 'D',
  V: 'B',
  N: 'N',
  a: 't',
  t: 'a',
  g: 'c',
  c: 'g',
  r: 'y',
  y: 'r',
  m: 'k',
  k: 'm',
  s: 's',
  w: 'w',
  b: 'v',
  d: 'h',
  h: 'd',
  v: 'b',
  n: 'n',
};

class PrimerDesigner {
  // ---------------------------------------------------------------------------
  // Reaction conditions
  // ---------------------------------------------------------------------------

  /**
   * Default reaction conditions for every thermodynamic calculation. Monovalent,
   * Mg2+ and dNTP values are Primer3's defaults, so a reported Tm is directly
   * comparable with Primer3 / Primer-BLAST / primer3-py. The oligo concentration
   * keeps the app's historical 250 nM.
   */
  static DEFAULT_REACTION_CONDITIONS = Object.freeze({
    naConcentration: 0.05, // M monovalent cations
    mgConcentration: 0.0015, // M Mg2+
    dntpConcentration: 0.0006, // M total dNTP (chelates Mg2+ ~1:1)
    primerConcentration: 250e-9, // M oligo
  });

  /** Fill missing or invalid condition values from DEFAULT_REACTION_CONDITIONS (with optional polymerase protocol). */
  static resolveConditions(options = {}) {
    const defaults = this.DEFAULT_REACTION_CONDITIONS;
    const protoTm = options?.protocol?.designConstraints?.tmConditions || null;
    const source = protoTm ? { ...protoTm, ...(options || {}) } : options || {};
    const nonNegative = (value, fallback) => (Number.isFinite(value) && value >= 0 ? value : fallback);
    const positive = (value, fallback) => (Number.isFinite(value) && value > 0 ? value : fallback);
    const conditions = {
      naConcentration: nonNegative(source.naConcentration, defaults.naConcentration),
      mgConcentration: nonNegative(source.mgConcentration, defaults.mgConcentration),
      dntpConcentration: nonNegative(source.dntpConcentration, defaults.dntpConcentration),
      primerConcentration: positive(source.primerConcentration, defaults.primerConcentration),
    };
    // ln([Na+eq]) must be defined: a cation-free buffer falls back to the default Na+.
    if (this._sodiumEquivalent(conditions) <= 0) {
      conditions.naConcentration = defaults.naConcentration;
    }
    return conditions;
  }

  /**
   * Resolve reaction conditions from a structured PCR polymerase protocol.
   */
  static resolveConditionsFromProtocol(protocol = null, overrides = {}) {
    return this.resolveConditions({ ...(overrides || {}), protocol });
  }

  /**
   * Compute polymerase-specific recommended PCR annealing temperature (Ta)
   * given forward/reverse primer Tms and an optional polymerase protocol.
   */
  static calculateRecommendedTa(tmForward, tmReverse, protocol = null) {
    const Evaluator =
      typeof window !== 'undefined' && window.ProtocolRecipeEvaluator
        ? window.ProtocolRecipeEvaluator
        : typeof require === 'function'
          ? require('./protocol/ProtocolRecipeEvaluator')
          : null;
    if (Evaluator && typeof Evaluator.calculateRecommendedTa === 'function') {
      return Evaluator.calculateRecommendedTa([tmForward, tmReverse], protocol);
    }
    const valid = [tmForward, tmReverse].map(Number).filter(v => Number.isFinite(v) && v > 20);
    if (!valid.length) return 60.0;
    return Number(Math.min(72, Math.min(...valid) + 1).toFixed(1));
  }

  /**
   * Na+-equivalent concentration (M) of a buffer with Mg2+ and dNTP.
   * von Ahsen et al. (2001) Clin Chem 47:1956 — the conversion Primer3 applies
   * before its SantaLucia salt correction. dNTPs bind Mg2+, so only free Mg2+ counts.
   */
  static _sodiumEquivalent(conditions) {
    const freeMgMillimolar = Math.max(0, (conditions.mgConcentration - conditions.dntpConcentration) * 1000);
    return conditions.naConcentration + (120 * Math.sqrt(freeMgMillimolar)) / 1000;
  }

  /** Human-readable summary of the conditions a Tm/ΔG was computed under. */
  static describeConditions(options = {}) {
    const c = this.resolveConditions(options);
    const fmt = value => String(Number(value.toPrecision(3)));
    return (
      `${fmt(c.naConcentration * 1000)} mM Na⁺ · ${fmt(c.mgConcentration * 1000)} mM Mg²⁺ · ` +
      `${fmt(c.dntpConcentration * 1000)} mM dNTP · ${fmt(c.primerConcentration * 1e9)} nM oligo`
    );
  }

  /**
   * Calculate properties of a primer sequence
   * @param {string} sequence - DNA sequence of the primer
   * @param {Object} [options] - reaction conditions (see DEFAULT_REACTION_CONDITIONS)
   * @returns {Object} Primer properties including length, GC%, Tm and secondary structure
   */
  static calculateProperties(sequence, options = {}) {
    if (!sequence || typeof sequence !== 'string') {
      throw new Error('Valid DNA sequence is required');
    }

    const upper = sequence.toUpperCase();
    const invalidChars = upper.replace(/[ATCG]/g, '');
    const invalidRatio = invalidChars.length / upper.length;

    if (invalidRatio > 0.1) {
      throw new Error(
        `Sequence contains ${(invalidRatio * 100).toFixed(1)}% non-ATCG characters ` +
          `(${invalidChars.substring(0, 20)}...). Only A, T, C, G are supported for primer calculations.`
      );
    }

    const seq = upper.replace(/[^ATCG]/g, '');
    const length = seq.length;

    if (length === 0) {
      throw new Error('Sequence contains no valid DNA characters');
    }

    const warnings = [];
    if (invalidChars.length > 0) {
      warnings.push(`${invalidChars.length} non-ATCG character(s) were stripped from the sequence`);
    }

    const gCount = (seq.match(/G/g) || []).length;
    const cCount = (seq.match(/C/g) || []).length;
    const gcContent = ((gCount + cCount) / length) * 100;

    const conditions = this.resolveConditions(options);
    const tm = this.calculateTm(seq, conditions);
    const hairpin = this.calculateHairpin(seq, conditions);
    const selfDimer = this.calculateDimer(seq, seq, conditions);
    const threePrimeStability = this.calculateThreePrimeStability(seq);

    const result = {
      sequence: seq,
      length: length,
      gcContent: Number(gcContent.toFixed(2)),
      tm: Number(tm.toFixed(2)),
      hasHairpinPotential: Boolean(hairpin?.flagged),
      hairpin,
      selfDimer,
      threePrimeStability,
      gcClampCount: this._threePrimeGcCount(seq),
      conditions,
    };

    if (warnings.length > 0) {
      result.warnings = warnings;
    }

    return result;
  }

  /**
   * Canonical melting-temperature model for a perfectly matched primer–template
   * duplex. Uses the nearest-neighbor thermodynamic model (SantaLucia 1998) — the
   * SAME engine that findBindingSites uses for binding Tm — so the Tm reported for
   * a primer is consistent across calculate_primer_properties, design output, and
   * binding-site prediction.
   *
   * The nearest-neighbor parameters were fitted on short oligos, so the model is
   * used down to MIN_NN_LENGTH nt; only shorter fragments (which are not primers)
   * fall back to the Wallace blend in `_calculateTm`.
   *
   * @param {string} sequence - primer sequence (5'→3')
   * @param {Object} [options] - reaction conditions (see DEFAULT_REACTION_CONDITIONS)
   * @returns {number} Tm in °C
   */
  static calculateTm(sequence, options = {}) {
    const seq = String(sequence || '')
      .toUpperCase()
      .replace(/[^ATCG]/g, '');
    if (seq.length === 0) return 0;

    if (seq.length < this.MIN_NN_LENGTH) {
      const gCount = (seq.match(/G/g) || []).length;
      const cCount = (seq.match(/C/g) || []).length;
      const gcContent = ((gCount + cCount) / seq.length) * 100;
      return this._calculateTm(seq, gCount, cCount, gcContent);
    }

    // A perfectly matched duplex: template === primer, so every nearest-neighbor
    // step uses Watson–Crick match parameters.
    return this._calculateBindingTm(seq, seq, this.resolveConditions(options)).tm;
  }

  /** Shortest oligo the nearest-neighbor Tm model is applied to. */
  static MIN_NN_LENGTH = 8;

  /**
   * Wallace-rule / basic-GC Tm approximation for fragments shorter than
   * MIN_NN_LENGTH. Not used for primers; calculateTm() is the reported Tm.
   */
  static _calculateTm(seq, gCount, cCount, gcContent) {
    const length = seq.length;
    const aCount = (seq.match(/A/g) || []).length;
    const tCount = (seq.match(/T/g) || []).length;

    const wallaceTm = 2 * (aCount + tCount) + 4 * (gCount + cCount);
    const saltAdjustedTm = 81.5 + 0.41 * gcContent - 675 / length;

    if (length < 14) {
      const weight = (length - 1) / 13;
      return wallaceTm * (1 - weight) + saltAdjustedTm * weight;
    }

    return saltAdjustedTm;
  }

  /**
   * Design ranked candidate primer pairs for a target sequence.
   * Integrates self-dimer, hetero-dimer, 3' stability, homopolymer repeats,
   * and optional exclusion regions/sequences directly into candidate scoring.
   */
  static designPrimerCandidates(targetSequence, options = {}) {
    if (!targetSequence || targetSequence.length < 150) {
      throw new Error('Target sequence must be at least 150bp to design primers');
    }

    const seq = targetSequence.toUpperCase().replace(/[^ATCG]/g, options.preserveCoordinates ? 'N' : '');
    if (seq.length < 150) {
      throw new Error(`After removing non-ATCG characters, only ${seq.length}bp remain. Need at least 150bp.`);
    }

    const conditions = this.resolveConditions(options);
    const targetTm = Number.isFinite(options.targetTm) ? options.targetTm : 60.0;
    const baseTmTolerance = Number.isFinite(options.tmTolerance) ? options.tmTolerance : 2.0;
    const minLen = Number.isFinite(options.minLen) ? Math.floor(options.minLen) : 18;
    const maxLen = Number.isFinite(options.maxLen) ? Math.floor(options.maxLen) : 25;
    const minPropSize = Number.isFinite(options.minProductSize)
      ? Math.floor(options.minProductSize)
      : Math.min(seq.length, 100);
    const maxPropSize = Number.isFinite(options.maxProductSize) ? Math.floor(options.maxProductSize) : seq.length;
    const hasCustomGcRange = Number.isFinite(options.minGcContent) || Number.isFinite(options.maxGcContent);
    const minGcContent = Number.isFinite(options.minGcContent) ? options.minGcContent : 40;
    const maxGcContent = Number.isFinite(options.maxGcContent) ? options.maxGcContent : 60;
    const gcClampOverride = typeof options.requireGcClamp === 'boolean' ? options.requireGcClamp : null;
    const avoidHairpinOverride = typeof options.avoidHairpin === 'boolean' ? options.avoidHairpin : null;
    const requiredAmpliconStart = Number.isFinite(options.requiredAmpliconStart)
      ? Math.max(0, Math.floor(options.requiredAmpliconStart))
      : null;
    const requiredAmpliconEnd = Number.isFinite(options.requiredAmpliconEnd)
      ? Math.min(seq.length, Math.ceil(options.requiredAmpliconEnd))
      : null;
    const topN = Number.isFinite(options.topN) ? Math.max(1, Math.min(50, Math.floor(options.topN))) : 5;
    const excludeSequences = new Set(
      (Array.isArray(options.excludeSequences) ? options.excludeSequences : [])
        .map(s => String(s || '').toUpperCase().replace(/[^ATCG]/g, ''))
        .filter(Boolean)
    );
    const excludeIntervals = Array.isArray(options.excludeIntervals) ? options.excludeIntervals : [];
    const searchWindow = Number.isFinite(options.searchWindow) ? Math.max(100, Math.floor(options.searchWindow)) : 350;

    if (minLen < 1 || maxLen < minLen) {
      throw new Error(`Invalid primer length range: minLen=${minLen}, maxLen=${maxLen}`);
    }
    if (minPropSize < 1 || maxPropSize < minPropSize) {
      throw new Error(`Invalid product size range: minProductSize=${minPropSize}, maxProductSize=${maxPropSize}`);
    }
    if (requiredAmpliconStart !== null && requiredAmpliconEnd !== null) {
      const requiredSpan = requiredAmpliconEnd - requiredAmpliconStart;
      if (maxPropSize < requiredSpan) {
        throw new Error(
          `maxProductSize (${maxPropSize}bp) is smaller than the required amplicon span (${requiredSpan}bp). Omit maxProductSize or increase it to at least ${requiredSpan}bp.`
        );
      }
    }
    if (minGcContent < 0 || maxGcContent > 100 || maxGcContent < minGcContent) {
      throw new Error(`Invalid GC range: minGcContent=${minGcContent}, maxGcContent=${maxGcContent}`);
    }

    const strictnessLevels = this._buildStrictnessLevels({
      baseTmTolerance,
      hasCustomGcRange,
      minGcContent,
      maxGcContent,
      gcClampOverride,
      avoidHairpinOverride,
    });

    for (const strictness of strictnessLevels) {
      const pairs = this._findPrimerPairsWithStrictness(
        seq,
        minLen,
        maxLen,
        targetTm,
        minPropSize,
        maxPropSize,
        strictness,
        {
          requiredAmpliconStart,
          requiredAmpliconEnd,
          conditions,
          excludeSequences,
          excludeIntervals,
          searchWindow,
        }
      );
      if (pairs && pairs.length > 0) {
        pairs.sort((a, b) => a.designScore - b.designScore);
        return pairs.slice(0, topN).map(pair => {
          pair.conditions = conditions;
          return pair;
        });
      }
    }

    return [];
  }

  /**
   * Design a primer pair for a given target sequence
   * @param {string} targetSequence - The DNA sequence to amplify
   * @param {Object} options - Design parameters (targetTm, minLen, maxLen)
   * @param {number} [options.requiredAmpliconStart] - 0-based offset the product must start at or before.
   * @param {number} [options.requiredAmpliconEnd] - 0-based exclusive offset the product must end at or after.
   * @returns {Object} Best primer pair found, or null if none match criteria
   */
  static designPrimerPair(targetSequence, options = {}) {
    const candidates = this.designPrimerCandidates(targetSequence, { ...options, topN: 1 });
    return candidates.length > 0 ? candidates[0] : null;
  }

  static _buildStrictnessLevels(options) {
    const { baseTmTolerance, hasCustomGcRange, minGcContent, maxGcContent, gcClampOverride, avoidHairpinOverride } =
      options;

    const gcRanges = hasCustomGcRange
      ? [
          [minGcContent, maxGcContent],
          [minGcContent, maxGcContent],
          [minGcContent, maxGcContent],
          [minGcContent, maxGcContent],
        ]
      : [
          [40, 60],
          [35, 65],
          [30, 70],
          [20, 80],
        ];
    const defaults = [
      { tmTol: baseTmTolerance, requireGcClamp: true, avoidHairpin: true },
      { tmTol: baseTmTolerance + 2.0, requireGcClamp: true, avoidHairpin: true },
      { tmTol: baseTmTolerance + 5.0, requireGcClamp: false, avoidHairpin: true },
      { tmTol: baseTmTolerance + 10.0, requireGcClamp: false, avoidHairpin: false },
    ];

    return defaults.map((strictness, index) => ({
      ...strictness,
      gcMin: gcRanges[index][0],
      gcMax: gcRanges[index][1],
      requireGcClamp: gcClampOverride === null ? strictness.requireGcClamp : gcClampOverride,
      avoidHairpin: avoidHairpinOverride === null ? strictness.avoidHairpin : avoidHairpinOverride,
    }));
  }

  static _findPrimerPairsWithStrictness(
    seq,
    minLen,
    maxLen,
    targetTm,
    minPropSize,
    maxPropSize,
    strictness,
    constraints = {}
  ) {
    const pairs = [];
    const {
      requiredAmpliconStart,
      requiredAmpliconEnd,
      excludeSequences = new Set(),
      excludeIntervals = [],
      searchWindow = 350,
    } = constraints;
    const conditions = constraints.conditions || this.resolveConditions();
    const hasRequiredStart = Number.isFinite(requiredAmpliconStart);
    const hasRequiredEnd = Number.isFinite(requiredAmpliconEnd);

    const searchRegionSize = Math.min(searchWindow, Math.floor(seq.length / 2));
    const forwardRegion = seq.substring(0, searchRegionSize);
    const forwardPrimers = this._findCandidatePrimersEfficient(
      forwardRegion,
      minLen,
      maxLen,
      targetTm,
      strictness,
      conditions,
      { excludeSequences, excludeIntervals, offsetBase: 0 }
    );

    const defaultReverseStart = Math.max(0, seq.length - searchRegionSize);
    const useInternalReverseWindow = !hasRequiredStart && !hasRequiredEnd && maxPropSize < defaultReverseStart + minLen;
    const reverseRegionStart = useInternalReverseWindow ? Math.max(0, minPropSize - maxLen) : defaultReverseStart;
    const reverseRegionEnd = useInternalReverseWindow
      ? Math.min(seq.length, searchRegionSize + maxPropSize)
      : seq.length;
    const reverseRegion = seq.substring(reverseRegionStart, reverseRegionEnd);

    const reverseCandidatesRaw = this._findCandidatePrimersEfficient(
      reverseRegion,
      minLen,
      maxLen,
      targetTm,
      strictness,
      conditions,
      { excludeSequences: null, excludeIntervals, offsetBase: reverseRegionStart }
    );

    const reversePrimers = reverseCandidatesRaw
      .map(cand => ({
        sequence: this.reverseComplement(cand.sequence),
        startPos: reverseRegionStart + cand.startPos,
        endPos: reverseRegionStart + cand.endPos,
        length: cand.length,
        tm: cand.tm,
        gcContent: cand.gcContent,
        qualityPenalty: cand.qualityPenalty || 0,
      }))
      .filter(rp => !excludeSequences || !excludeSequences.has(rp.sequence));

    const MAX_PAIRS = 80;
    for (const fp of forwardPrimers) {
      if (pairs.length >= MAX_PAIRS) break;
      for (const rp of reversePrimers) {
        const productSize = rp.endPos - fp.startPos;

        if (productSize >= minPropSize && productSize <= maxPropSize) {
          if (hasRequiredStart && fp.startPos > requiredAmpliconStart) {
            continue;
          }
          if (hasRequiredEnd && rp.endPos < requiredAmpliconEnd) {
            continue;
          }

          const tmDiff = Math.abs(fp.tm - rp.tm);
          if (tmDiff <= strictness.tmTol) {
            const heteroDimer = this.calculateDimer(fp.sequence, rp.sequence, conditions);
            // Reject severe 3'-anchored hetero-dimers in strict tiers
            if (strictness.avoidHairpin && heteroDimer?.flagged && heteroDimer.involves3Prime) {
              continue;
            }
            const dimerPenalty = heteroDimer?.flagged ? (heteroDimer.involves3Prime ? 12 : 5) : 0;
            const extraUpstream = hasRequiredStart ? Math.max(0, requiredAmpliconStart - fp.startPos) : 0;
            const extraDownstream = hasRequiredEnd ? Math.max(0, rp.endPos - requiredAmpliconEnd) : 0;
            const designScore =
              tmDiff +
              (fp.qualityPenalty || 0) +
              (rp.qualityPenalty || 0) +
              dimerPenalty +
              (extraUpstream + extraDownstream) / 1000;
            const entry = {
              forward: {
                sequence: fp.sequence,
                tm: fp.tm,
                gcContent: fp.gcContent,
                length: fp.length,
                bindStart: fp.startPos,
                bindEnd: fp.startPos + fp.length,
              },
              reverse: {
                sequence: rp.sequence,
                tm: rp.tm,
                gcContent: rp.gcContent,
                length: rp.length,
                bindStart: rp.endPos - rp.length,
                bindEnd: rp.endPos,
              },
              productSize: productSize,
              tmDifference: Number(tmDiff.toFixed(2)),
              designScore: Number(designScore.toFixed(4)),
            };
            if (heteroDimer) entry.heteroDimer = heteroDimer;
            pairs.push(entry);
            if (pairs.length >= MAX_PAIRS) break;
          }
        }
      }
    }

    return pairs;
  }

  /**
   * Efficient candidate primer finder using sliding window for GC calculation.
   * Incorporates nearest-neighbor Tm, GC clamp, hairpin, self-dimer, 3' stability,
   * homopolymer/dinucleotide repeats, and optional exclusion constraints.
   */
  static _findCandidatePrimersEfficient(seq, minLen, maxLen, targetTm, strictness, conditions = null, filterOpts = {}) {
    const reaction = conditions || this.resolveConditions();
    const { tmTol, gcMin, gcMax, requireGcClamp, avoidHairpin } = strictness;
    const { excludeSequences = null, excludeIntervals = [], offsetBase = 0 } = filterOpts;
    const MAX_CANDIDATES = 200;
    const candidates = [];

    const overlapsExcluded = (start, end) =>
      excludeIntervals.some(interval => {
        const s = Number(interval?.start);
        const e = Number(interval?.end);
        return Number.isFinite(s) && Number.isFinite(e) && start < e && end > s;
      });

    for (let i = 0; i <= seq.length - minLen && candidates.length < MAX_CANDIDATES; i++) {
      let gcInWindow = 0;
      for (let k = i; k < i + minLen; k++) {
        const ch = seq[k];
        if (ch === 'G' || ch === 'C') gcInWindow++;
      }

      for (let len = minLen; len <= maxLen && i + len <= seq.length && candidates.length < MAX_CANDIDATES; len++) {
        if (len > minLen) {
          const addedChar = seq[i + len - 1];
          if (addedChar === 'G' || addedChar === 'C') gcInWindow++;
        }

        const gcContent = (gcInWindow / len) * 100;

        if (gcContent < gcMin || gcContent > gcMax) continue;

        const absStart = offsetBase + i;
        const absEnd = absStart + len;
        if (excludeIntervals.length && overlapsExcluded(absStart, absEnd)) continue;

        const subSeq = seq.substring(i, i + len);
        if (subSeq.includes('N')) continue;
        if (excludeSequences && excludeSequences.has(subSeq)) continue;

        const tm = this.calculateTm(subSeq, reaction);
        if (Math.abs(tm - targetTm) > tmTol) continue;

        if (requireGcClamp) {
          const lastChar = subSeq[subSeq.length - 1];
          if (lastChar !== 'G' && lastChar !== 'C') continue;
        }

        const hairpin = this.calculateHairpin(subSeq, reaction);
        if (avoidHairpin && hairpin?.flagged) continue;

        const selfDimer = this.calculateDimer(subSeq, subSeq, reaction);
        if (avoidHairpin && selfDimer?.flagged && selfDimer.involves3Prime) continue;

        const repeats = this.findRepeats(subSeq);
        if (avoidHairpin && (repeats.longestRun.length > 5 || repeats.longestDinucleotide.repeats > 4)) continue;

        let qualityPenalty = Math.abs(tm - targetTm) * 0.25;
        if (hairpin?.flagged) qualityPenalty += hairpin.involves3Prime ? 6 : 3;
        if (selfDimer?.flagged) qualityPenalty += selfDimer.involves3Prime ? 6 : 2.5;
        if (repeats.longestRun.length > 4) qualityPenalty += 2;
        const threePrimeGc = this._threePrimeGcCount(subSeq);
        if (threePrimeGc >= 4) qualityPenalty += 1.5;

        candidates.push({
          startPos: i,
          endPos: i + len,
          length: len,
          sequence: subSeq,
          tm: Number(tm.toFixed(2)),
          gcContent: Number(gcContent.toFixed(2)),
          qualityPenalty: Number(qualityPenalty.toFixed(3)),
        });
      }
    }

    return candidates.sort((a, b) => a.qualityPenalty - b.qualityPenalty);
  }

  // ---------------------------------------------------------------------------
  // Nearest-Neighbor Thermodynamic Parameters
  // ---------------------------------------------------------------------------

  /**
   * Watson-Crick nearest-neighbor ΔH (kcal/mol) and ΔS (cal/mol·K) parameters.
   * Reference: SantaLucia, J. (1998). Proc Natl Acad Sci USA 95:1460-1465.
   * Key format: 5'-XY-3' / 3'-X'Y'-5' encoded as "XY" (primer dinucleotide, 5'→3').
   */
  static _NN_MATCH_PARAMS = {
    AA: { dH: -7.9, dS: -22.2 }, // AA/TT
    AT: { dH: -7.2, dS: -20.4 }, // AT/TA
    TA: { dH: -7.2, dS: -21.3 }, // TA/AT
    CA: { dH: -8.5, dS: -22.7 }, // CA/GT
    GT: { dH: -8.4, dS: -22.4 }, // GT/CA
    CT: { dH: -7.8, dS: -21.0 }, // CT/GA
    GA: { dH: -8.2, dS: -22.2 }, // GA/CT
    CG: { dH: -10.6, dS: -27.2 }, // CG/GC
    GC: { dH: -9.8, dS: -24.4 }, // GC/CG
    GG: { dH: -8.0, dS: -19.9 }, // GG/CC
    TT: { dH: -7.9, dS: -22.2 }, // TT/AA
    TG: { dH: -8.5, dS: -22.7 }, // TG/AC
    AC: { dH: -8.4, dS: -22.4 }, // AC/TG
    TC: { dH: -8.2, dS: -22.2 }, // TC/AG
    AG: { dH: -7.8, dS: -21.0 }, // AG/TC
    CC: { dH: -8.0, dS: -19.9 }, // CC/GG
  };

  /**
   * Internal single-mismatch nearest-neighbor ΔH/ΔS parameters.
   * References:
   *   - Allawi & SantaLucia (1997) Biochemistry 36:10581 (G·T mismatches)
   *   - Allawi & SantaLucia (1998a) Biochemistry 37:9435 (G·A mismatches)
   *   - Allawi & SantaLucia (1998b) Biochemistry 37:2170 (C·T mismatches)
   *   - Allawi & SantaLucia (1998c) Nucl Acids Res 26:2694 (A·C mismatches)
   *
   * Key format: "PrimerDinuc/TemplateDinuc" — the primer bases in 5'→3' over
   * the template bases in 3'→5' (antiparallel). Only internal mismatch contexts
   * are tabulated; terminal mismatches use a simplified penalty.
   *
   * Each entry replaces the matched NN parameter when a mismatch is present at
   * the junction between the two dinucleotide bases.
   */
  static _NN_MISMATCH_PARAMS = {
    // --- G·T (and T·G) mismatches ---
    'AG/TT': { dH: -0.9, dS: -4.3 },
    'AT/TG': { dH: -2.3, dS: -8.9 },
    'CG/GT': { dH: -5.2, dS: -15.4 },
    'CT/GG': { dH: -3.2, dS: -10.4 },
    'GG/CT': { dH: -4.1, dS: -11.7 },
    'GT/CG': { dH: -5.2, dS: -15.4 },
    'TG/AT': { dH: -2.3, dS: -8.9 },
    'TT/AG': { dH: -0.9, dS: -4.3 },
    // --- G·A (and A·G) mismatches ---
    'AA/TG': { dH: -0.6, dS: -2.3 },
    'AG/TA': { dH: -0.7, dS: -2.3 },
    'CA/GG': { dH: -0.7, dS: -2.3 },
    'CG/GA': { dH: -4.0, dS: -13.2 },
    'GA/CG': { dH: -0.6, dS: -1.0 },
    'GG/CA': { dH: 0.5, dS: 3.2 },
    'TA/AG': { dH: 0.7, dS: 0.7 },
    'TG/AA': { dH: 3.0, dS: 7.4 },
    // --- C·T (and T·C) mismatches ---
    'AC/TG': { dH: 0.7, dS: 0.2 },
    'AT/TC': { dH: -1.2, dS: -6.2 },
    'CC/GG': { dH: -0.8, dS: -4.5 },
    'CT/GC': { dH: -1.5, dS: -6.1 },
    'GC/CT': { dH: 2.3, dS: 5.4 },
    'GT/CC': { dH: 5.2, dS: 13.5 },
    'TC/AT': { dH: -1.2, dS: -6.2 },
    'TT/AC': { dH: 0.7, dS: 0.2 },
    // --- A·C (and C·A) mismatches ---
    'AA/TC': { dH: 2.3, dS: 4.6 },
    'AC/TA': { dH: 5.3, dS: 14.6 },
    'CA/GC': { dH: 1.9, dS: 3.7 },
    'CC/GA': { dH: 0.6, dS: -0.6 },
    'GA/CC': { dH: 5.2, dS: 14.2 },
    'GC/CA': { dH: -0.7, dS: -3.8 },
    'TA/AC': { dH: 3.4, dS: 8.0 },
    'TC/AA': { dH: 7.6, dS: 20.2 },
    // --- A·A mismatches ---
    'AA/TA': { dH: 1.2, dS: 1.7 },
    'CA/GA': { dH: -0.9, dS: -4.2 },
    'GA/CA': { dH: -2.9, dS: -9.8 },
    'TA/AA': { dH: 4.7, dS: 12.9 },
    // --- C·C mismatches ---
    'AC/TC': { dH: 0.0, dS: -4.4 },
    'CC/GC': { dH: -1.5, dS: -7.2 },
    'GC/CC': { dH: 3.6, dS: 8.9 },
    'TC/AC': { dH: 6.1, dS: 16.4 },
    // --- G·G mismatches ---
    'AG/TG': { dH: -3.1, dS: -9.5 },
    'CG/GG': { dH: -4.9, dS: -15.3 },
    'GG/CG': { dH: -6.0, dS: -15.8 },
    'TG/AG': { dH: 1.6, dS: 3.6 },
    // --- T·T mismatches ---
    'AT/TT': { dH: -2.7, dS: -10.8 },
    'CT/GT': { dH: -5.0, dS: -15.8 },
    'GT/CT': { dH: -2.2, dS: -8.4 },
    'TT/AT': { dH: 0.2, dS: -1.5 },
  };

  /**
   * Look up a single-mismatch stack. The table lists each context once; the same
   * stack read from the other strand ("XY/AB" rotated 180° is "BA/YX") covers the
   * mismatch-first orientation.
   */
  static _mismatchParams(key) {
    const direct = this._NN_MISMATCH_PARAMS[key];
    if (direct) return direct;
    const [top, bottom] = key.split('/');
    if (!top || !bottom || top.length !== 2 || bottom.length !== 2) return null;
    return this._NN_MISMATCH_PARAMS[`${bottom[1]}${bottom[0]}/${top[1]}${top[0]}`] || null;
  }

  /**
   * Position-dependent mismatch penalty weights (indexed from 3' end, 0-based).
   * A mismatch at the 3' terminal (index 0) is penalized most heavily because
   * DNA polymerase extends from the 3' hydroxyl — a terminal mismatch nearly
   * abolishes extension. Mismatches toward the 5' end primarily affect Tm/binding
   * stability but not polymerase extension.
   *
   * Reference: Primer-BLAST (Ye et al., 2012, BMC Bioinformatics 13:134)
   */
  static _POSITION_WEIGHTS = [
    10.0, // position 1 from 3' end (terminal) — near-complete extension block
    7.0, // position 2
    5.0, // position 3
    3.0, // position 4
    2.0, // position 5
  ];

  static _DEFAULT_POSITION_WEIGHT = 1.0; // positions 6+ (5' region)

  /**
   * DNA bulge loop initiation ΔG°37 (kcal/mol) — SantaLucia & Hicks (2004) Table 4.
   * For 1-nt bulges, the flanking Watson–Crick stack is preserved (coaxial stacking);
   * for ≥2-nt bulges, the intervening stack is broken.
   */
  static _BULGE_LOOP_DG = {
    1: 3.8,
    2: 2.9,
    3: 3.1,
    4: 3.2,
    5: 3.3,
    6: 3.5,
  };

  /** Bulge loop ΔG°37 (kcal/mol), extrapolated beyond 6 nt via Jacobson–Stockmayer. */
  static _bulgeLoopDeltaG(bulgeLength) {
    if (bulgeLength <= 0) return 0;
    const table = this._BULGE_LOOP_DG;
    if (table[bulgeLength] !== undefined) return table[bulgeLength];
    return table[6] + 2.44 * 0.0019872 * 310.15 * Math.log(bulgeLength / 6);
  }

  // ---------------------------------------------------------------------------
  // Gapped Primer–Template Alignment (Affine-Gap Gotoh DP)
  // ---------------------------------------------------------------------------

  /**
   * Align a primer sequence (5'→3') against a template sequence (also in the
   * primer's 5'→3' orientation) using affine-gap Gotoh dynamic programming.
   *
   * Supports both:
   * - `semiGlobal: true` (default): free leading/trailing template gaps so the
   *   entire primer aligns to the optimal substring of `templateSeq`.
   * - `semiGlobal: false`: end-to-end global alignment (used when comparing a
   *   primer annealing region against a fixed genomic binding window).
   *
   * @param {string} primerSeq - Primer sequence (5'→3'), uppercased ATCG/IUPAC
   * @param {string} templateSeq - Template sequence (5'→3' in primer frame)
   * @param {Object} [options]
   * @param {boolean} [options.semiGlobal=true]
   * @returns {Object|null} Alignment result with aligned strings, CIGAR, mismatch & indel details
   */
  /** Reusable scratch buffers for Gotoh DP to avoid per-candidate GC churn. */
  static _gotohScratch = { size: 0, M: null, I: null, D: null, tbM: null, tbI: null, tbD: null };

  static _getGotohBuffers(size) {
    const buf = this._gotohScratch;
    if (buf.size < size) {
      const alloc = Math.max(size, 1024);
      buf.size = alloc;
      buf.M = new Int32Array(alloc);
      buf.I = new Int32Array(alloc);
      buf.D = new Int32Array(alloc);
      buf.tbM = new Uint8Array(alloc);
      buf.tbI = new Uint8Array(alloc);
      buf.tbD = new Uint8Array(alloc);
    }
    return buf;
  }

  static alignPrimerToTemplate(primerSeq, templateSeq, options = {}) {
    const pSeq = String(primerSeq || '')
      .toUpperCase()
      .replace(/[^ATCGN]/g, '');
    const tSeq = String(templateSeq || '')
      .toUpperCase()
      .replace(/[^ATCGN]/g, '');
    const m = pSeq.length;
    const n = tSeq.length;
    if (m === 0 || n === 0) return null;

    const semiGlobal = options.semiGlobal !== false;

    // Integer-scaled Gotoh affine-gap scores (×2):
    // Match +2.0 (+4), Mismatch -2.0 (-4), Gap open -3.5 (-7), Gap extend -1.5 (-3)
    // → 1-bp gap = -10, 2-bp gap = -13, 3-bp gap = -16.
    // Guarantees: 1 substitution (-4) always beats 1 ins + 1 del (-20),
    // contiguous multi-base indels beat split gaps, and terminal mismatches beat terminal gaps.
    const MATCH = 4;
    const MISMATCH = -4;
    const GAP_OPEN = -7;
    const GAP_EXTEND = -3;
    const NEG_INF = -1000000000;

    const cols = n + 1;
    const size = (m + 1) * cols;
    const { M, I, D, tbM, tbI, tbD } = this._getGotohBuffers(size);

    M[0] = 0;
    I[0] = NEG_INF;
    D[0] = NEG_INF;

    for (let j = 1; j <= n; j++) {
      if (semiGlobal) {
        M[j] = 0;
        I[j] = NEG_INF;
        D[j] = NEG_INF;
      } else {
        M[j] = NEG_INF;
        I[j] = NEG_INF;
        D[j] = GAP_OPEN + j * GAP_EXTEND;
        tbD[j] = j === 1 ? 0 : 2;
      }
    }

    for (let i = 1; i <= m; i++) {
      const idx = i * cols;
      M[idx] = NEG_INF;
      D[idx] = NEG_INF;
      I[idx] = GAP_OPEN + i * GAP_EXTEND;
      tbI[idx] = i === 1 ? 0 : 1;
    }

    for (let i = 1; i <= m; i++) {
      const pChar = pSeq[i - 1];
      const row = i * cols;
      const prevRow = (i - 1) * cols;
      for (let j = 1; j <= n; j++) {
        const idx = row + j;
        const diag = prevRow + (j - 1);
        const up = prevRow + j;
        const left = row + (j - 1);

        const sub = pChar === tSeq[j - 1] ? MATCH : MISMATCH;

        // M[i][j]
        let bestM = M[diag];
        let fromM = 0;
        if (I[diag] > bestM) {
          bestM = I[diag];
          fromM = 1;
        }
        if (D[diag] > bestM) {
          bestM = D[diag];
          fromM = 2;
        }
        M[idx] = bestM + sub;
        tbM[idx] = fromM;

        // I[i][j]: primer[i-1] aligned to '-' (insertion in primer)
        const iFromI = I[up] + GAP_EXTEND;
        const iFromM = M[up] + GAP_OPEN + GAP_EXTEND;
        const iFromD = D[up] + GAP_OPEN + GAP_EXTEND;
        let bestI = iFromI;
        let fromI = 1;
        if (iFromM > bestI) {
          bestI = iFromM;
          fromI = 0;
        }
        if (iFromD > bestI) {
          bestI = iFromD;
          fromI = 2;
        }
        I[idx] = bestI;
        tbI[idx] = fromI;

        // D[i][j]: '-' aligned to template[j-1] (deletion in primer)
        const dFromD = D[left] + GAP_EXTEND;
        const dFromM = M[left] + GAP_OPEN + GAP_EXTEND;
        const dFromI = I[left] + GAP_OPEN + GAP_EXTEND;
        let bestD = dFromD;
        let fromD = 2;
        if (dFromM > bestD) {
          bestD = dFromM;
          fromD = 0;
        }
        if (dFromI > bestD) {
          bestD = dFromI;
          fromD = 1;
        }
        D[idx] = bestD;
        tbD[idx] = fromD;
      }
    }

    // Termination
    let endJ = n;
    let state = 0;
    let bestScore = NEG_INF;
    const lastRow = m * cols;

    if (semiGlobal) {
      for (let j = 1; j <= n; j++) {
        const idx = lastRow + j;
        if (M[idx] > bestScore) {
          bestScore = M[idx];
          endJ = j;
          state = 0;
        }
        if (I[idx] > bestScore) {
          bestScore = I[idx];
          endJ = j;
          state = 1;
        }
      }
    } else {
      const idx = lastRow + n;
      bestScore = M[idx];
      state = 0;
      if (I[idx] > bestScore) {
        bestScore = I[idx];
        state = 1;
      }
      if (D[idx] > bestScore) {
        bestScore = D[idx];
        state = 2;
      }
    }

    if (bestScore <= NEG_INF / 2) return null;

    // Traceback
    const alignedP = [];
    const alignedT = [];
    let i = m;
    let j = endJ;

    while (i > 0 || j > 0) {
      if (semiGlobal && i === 0) break;
      const idx = i * cols + j;
      if (state === 0) {
        const prev = tbM[idx];
        alignedP.push(pSeq[i - 1]);
        alignedT.push(tSeq[j - 1]);
        i--;
        j--;
        state = prev;
      } else if (state === 1) {
        const prev = tbI[idx];
        alignedP.push(pSeq[i - 1]);
        alignedT.push('-');
        i--;
        state = prev;
      } else {
        const prev = tbD[idx];
        alignedP.push('-');
        alignedT.push(tSeq[j - 1]);
        j--;
        state = prev;
      }
    }

    alignedP.reverse();
    alignedT.reverse();

    const alignedPrimer = alignedP.join('');
    const alignedTemplate = alignedT.join('');
    return this._summarizeAlignment(alignedPrimer, alignedTemplate, {
      templateStart: j,
      templateEnd: endJ,
      dpScore: bestScore / 2,
      primerLength: m,
    });
  }

  /**
   * Parse an aligned primer/template pair (both in primer 5'→3' orientation)
   * into mismatch details, indel details, CIGAR, and 3'-end metrics.
   */
  static _summarizeAlignment(alignedPrimer, alignedTemplate, meta = {}) {
    const len = alignedPrimer.length;
    const pLen = Number.isFinite(meta.primerLength) ? meta.primerLength : alignedPrimer.replace(/-/g, '').length;

    const mismatchDetails = [];
    const mismatchPositions = [];
    const indelDetails = [];
    let threePrimeMismatches = 0;
    let threePrimeIndels = 0;
    let terminalMismatch = false;
    let insertions = 0;
    let deletions = 0;
    let matches = 0;

    // CIGAR assembly
    const cigarOps = [];
    const pushOp = op => {
      const last = cigarOps[cigarOps.length - 1];
      if (last && last.op === op) last.count++;
      else cigarOps.push({ op, count: 1 });
    };

    let pIdx = 0; // 0-based index in ungapped primer (5'→3')
    let tIdx = 0; // 0-based index in ungapped aligned template window (5'→3' in primer frame)
    let activeIndel = null;

    const flushIndel = () => {
      if (!activeIndel) return;
      indelDetails.push(activeIndel);
      activeIndel = null;
    };

    for (let col = 0; col < len; col++) {
      const pb = alignedPrimer[col];
      const tb = alignedTemplate[col];

      if (pb !== '-' && tb !== '-') {
        flushIndel();
        if (pb === tb) {
          matches++;
          pushOp('=');
        } else {
          pushOp('X');
          const posFrom3Prime = pLen - 1 - pIdx;
          if (posFrom3Prime < 5) threePrimeMismatches++;
          if (posFrom3Prime === 0) terminalMismatch = true;
          mismatchPositions.push(pIdx);
          mismatchDetails.push({
            position: pIdx,
            templateIndex: tIdx,
            alignmentIndex: col,
            posFrom3Prime,
            primer: pb,
            template: tb,
            type: this._classifyMismatch(pb, tb),
          });
        }
        pIdx++;
        tIdx++;
      } else if (tb === '-') {
        // Insertion in primer (extra base in primer, gap in template)
        pushOp('I');
        insertions++;
        const posFrom3Prime = pLen - 1 - pIdx;
        if (posFrom3Prime < 5) threePrimeIndels++;
        if (posFrom3Prime === 0) terminalMismatch = true;
        if (activeIndel && activeIndel.type === 'insertion') {
          activeIndel.length++;
          activeIndel.bases += pb;
          activeIndel.posFrom3Prime = Math.min(activeIndel.posFrom3Prime, posFrom3Prime);
        } else {
          flushIndel();
          activeIndel = {
            type: 'insertion',
            primerIndex: pIdx,
            templateIndex: tIdx,
            alignmentIndex: col,
            length: 1,
            bases: pb,
            posFrom3Prime,
          };
        }
        pIdx++;
      } else {
        // Deletion in primer (gap in primer, extra base in template)
        pushOp('D');
        deletions++;
        // Deletion sits immediately before primer base `pIdx`; distance from 3' end is `pLen - pIdx`.
        const posFrom3Prime = Math.max(0, pLen - pIdx);
        if (posFrom3Prime < 5) threePrimeIndels++;
        if (posFrom3Prime === 0) terminalMismatch = true;
        if (activeIndel && activeIndel.type === 'deletion') {
          activeIndel.length++;
          activeIndel.bases += tb;
        } else {
          flushIndel();
          activeIndel = {
            type: 'deletion',
            primerIndex: pIdx,
            templateIndex: tIdx,
            alignmentIndex: col,
            length: 1,
            bases: tb,
            posFrom3Prime,
          };
        }
        tIdx++;
      }
    }
    flushIndel();

    const indels = insertions + deletions;
    const totalMismatches = mismatchDetails.length;
    const totalEdits = totalMismatches + indels;
    const hasTerminalGap =
      alignedPrimer[0] === '-' ||
      alignedPrimer[len - 1] === '-' ||
      alignedTemplate[0] === '-' ||
      alignedTemplate[len - 1] === '-';
    const cigar = cigarOps.map(entry => `${entry.count}${entry.op}`).join('');
    const bindingScore = this._calculateGappedBindingScore(pLen, mismatchDetails, mismatchPositions, indelDetails);

    return {
      alignedPrimer,
      alignedTemplate,
      cigar,
      templateStart: meta.templateStart ?? 0,
      templateEnd: meta.templateEnd ?? tIdx,
      dpScore: meta.dpScore,
      matches,
      totalMismatches,
      indels,
      insertions,
      deletions,
      totalEdits,
      hasIndels: indels > 0,
      hasTerminalGap,
      threePrimeMismatches,
      threePrimeIndels,
      threePrimeEdits: threePrimeMismatches + threePrimeIndels,
      terminalMismatch,
      consecutiveRuns: this._maxConsecutiveRun(mismatchPositions),
      mismatchPositions,
      mismatchDetails,
      indelDetails,
      bindingScore,
    };
  }

  /**
   * Composite binding score (0–100) extending `_calculateBindingScore` to account
   * for insertions and deletions (bulge loops). When no indels are present, this
   * returns the exact same score as `_calculateBindingScore`.
   */
  static _calculateGappedBindingScore(primerLength, mismatchDetails, mismatchPositions, indelDetails = []) {
    if (!indelDetails || indelDetails.length === 0) {
      return this._calculateBindingScore(primerLength, mismatchDetails, mismatchPositions);
    }

    const totalIndelBases = indelDetails.reduce((sum, ind) => sum + ind.length, 0);
    // Each indel base costs 1.4× a substitution in the overall edit budget.
    const effectiveEdits = mismatchDetails.length + totalIndelBases * 1.4;
    const totalEditPenalty = Math.min(1.0, effectiveEdits / (primerLength * 0.4));

    // Position-dependent 3' penalty (indels near 3' end distort the polymerase active site).
    let positionPenaltySum = 0;
    const maxPositionPenalty = this._POSITION_WEIGHTS[0];
    for (const mm of mismatchDetails) {
      const idx = mm.posFrom3Prime;
      const weight = idx < this._POSITION_WEIGHTS.length ? this._POSITION_WEIGHTS[idx] : this._DEFAULT_POSITION_WEIGHT;
      positionPenaltySum += weight;
    }
    for (const ind of indelDetails) {
      const idx = Math.max(0, ind.posFrom3Prime);
      const baseWeight =
        idx < this._POSITION_WEIGHTS.length ? this._POSITION_WEIGHTS[idx] : this._DEFAULT_POSITION_WEIGHT;
      positionPenaltySum += baseWeight * (1.2 + 0.35 * (ind.length - 1));
    }
    const positionPenalty = Math.min(1.0, positionPenaltySum / (maxPositionPenalty * 2));

    // Consecutive disruption penalty (bulges + consecutive mismatches).
    const maxRun = this._maxConsecutiveRun(mismatchPositions);
    const maxIndelLen = indelDetails.reduce((max, ind) => Math.max(max, ind.length), 0);
    const consecutivePenalty = maxRun >= 3 || maxIndelLen >= 3 ? 1.0 : maxRun >= 2 || maxIndelLen >= 2 ? 0.65 : 0.35;

    // Type / bulge penalty (indels penalize more heavily than transversions).
    let typePenaltySum = 0;
    for (const mm of mismatchDetails) {
      typePenaltySum += mm.type === 'transversion' ? 1.0 : 0.6;
    }
    for (const ind of indelDetails) {
      typePenaltySum += 1.3 + 0.5 * (ind.length - 1);
    }
    const typePenalty = Math.min(1.0, typePenaltySum / (primerLength * 0.3));

    const totalPenalty =
      totalEditPenalty * 0.3 + positionPenalty * 0.35 + consecutivePenalty * 0.1 + typePenalty * 0.25;

    const score = Math.max(0, (1.0 - totalPenalty) * 100);
    return Number(score.toFixed(1));
  }

  /**
   * Nearest-neighbor binding Tm and ΔG°37 for a gapped primer–template duplex.
   * Delegates to `_calculateBindingTm` when no gaps are present so ungapped
   * thermodynamics remain bit-for-bit identical.
   *
   * Models bulge loops using SantaLucia & Hicks (2004) Table 4:
   * - 1-nt bulge: retains the flanking Watson–Crick stack across the bulge and
   *   adds the 1-nt bulge initiation penalty (+4.0 kcal/mol).
   * - ≥2-nt bulge: breaks the intervening stack and adds the bulge loop
   *   initiation penalty (+2.9..+3.5 kcal/mol, Jacobson–Stockmayer above 6 nt).
   */
  static _calculateGappedBindingTm(alignedPrimer, alignedTemplate, conditions = null) {
    if (!alignedPrimer.includes('-') && !alignedTemplate.includes('-')) {
      return this._calculateBindingTm(alignedPrimer, alignedTemplate, conditions);
    }

    const reaction = this.resolveConditions(conditions || {});
    const primerConc = reaction.primerConcentration;
    const R = 1.987;
    const T = 310.15;
    const complement = { A: 'T', T: 'A', G: 'C', C: 'G' };

    // Extract paired columns and track bulge gaps between consecutive paired columns.
    const pairedCols = [];
    for (let i = 0; i < alignedPrimer.length; i++) {
      if (alignedPrimer[i] !== '-' && alignedTemplate[i] !== '-') {
        pairedCols.push(i);
      }
    }
    if (pairedCols.length < 2) {
      return { tm: 0, deltaG: 0, deltaH: 0, deltaS: 0 };
    }

    let totalDH = 0.2;
    let totalDS = -5.6;

    const firstP = alignedPrimer[pairedCols[0]];
    const lastP = alignedPrimer[pairedCols[pairedCols.length - 1]];
    if (firstP === 'A' || firstP === 'T') {
      totalDH += 2.2;
      totalDS += 6.9;
    }
    if (lastP === 'A' || lastP === 'T') {
      totalDH += 2.2;
      totalDS += 6.9;
    }

    const addStack = (colA, colB) => {
      const p0 = alignedPrimer[colA];
      const p1 = alignedPrimer[colB];
      const t0 = alignedTemplate[colA];
      const t1 = alignedTemplate[colB];
      const primerDinuc = p0 + p1;
      if (p0 === t0 && p1 === t1) {
        const params = this._NN_MATCH_PARAMS[primerDinuc];
        if (params) {
          totalDH += params.dH;
          totalDS += params.dS;
        }
      } else {
        const actualT0 = complement[t0] || t0;
        const actualT1 = complement[t1] || t1;
        const mmParams = this._mismatchParams(`${primerDinuc}/${actualT0}${actualT1}`);
        if (mmParams) {
          totalDH += mmParams.dH;
          totalDS += mmParams.dS;
        } else {
          totalDH += 1.0;
          totalDS += 1.0;
        }
      }
    };

    let stackCount = 0;
    for (let k = 0; k < pairedCols.length - 1; k++) {
      const colA = pairedCols[k];
      const colB = pairedCols[k + 1];
      const gapLen = colB - colA - 1;
      if (gapLen === 0) {
        addStack(colA, colB);
        stackCount++;
      } else if (gapLen === 1) {
        // 1-nt bulge: coaxial stacking keeps the flanking NN stack + enthalpic bulge penalty.
        addStack(colA, colB);
        stackCount++;
        const bulgeDG = this._bulgeLoopDeltaG(1);
        totalDH += bulgeDG;
      } else {
        // ≥2-nt bulge: intervening stack is broken; apply bulge loop initiation
        // plus SantaLucia & Hicks (2004) A·T closing-pair penalty (+0.5 kcal/mol per A/T).
        let bulgeDG = this._bulgeLoopDeltaG(gapLen);
        const leftP = alignedPrimer[colA];
        const rightP = alignedPrimer[colB];
        if (leftP === 'A' || leftP === 'T') bulgeDG += 0.5;
        if (rightP === 'A' || rightP === 'T') bulgeDG += 0.5;
        totalDS -= (bulgeDG * 1000) / T;
      }
    }

    const saltCorrection = 0.368 * Math.max(1, stackCount) * Math.log(this._sodiumEquivalent(reaction));
    const correctedDS = totalDS + saltCorrection;
    const tm = (totalDH * 1000) / (correctedDS + R * Math.log(primerConc / 4)) - 273.15;
    const deltaG = totalDH - T * (correctedDS / 1000);

    return {
      tm: Number.isFinite(tm) ? tm : 0,
      deltaG: Number.isFinite(deltaG) ? deltaG : 0,
      deltaH: totalDH,
      deltaS: correctedDS,
    };
  }

  // ---------------------------------------------------------------------------
  // Binding Site Detection (Mismatch- & Indel-Tolerant)
  // ---------------------------------------------------------------------------

  /**
   * Find binding sites for a primer in a template sequence with scientifically
   * rigorous mismatch and insertion/deletion (indel) tolerance.
   *
   * Uses pigeonhole seed-and-extend with affine-gap Gotoh alignment when indels
   * are enabled, position-dependent scoring (3' end weighted), optional
   * nearest-neighbor thermodynamic Tm estimation (including bulge loops), and
   * configurable filtering for 3' end specificity.
   *
   * @param {string} primer - The primer sequence (5'→3')
   * @param {string} template - The template sequence (e.g., a chromosome)
   * @param {number} maxMismatches - Maximum allowed base substitutions (default: 3)
   * @param {Object} options - Advanced options:
   *   @param {number} [options.maxSites=10000] - Maximum sites to return
   *   @param {number} [options.maxIndels] - Max inserted/deleted bases allowed
   *                   (default: 0 when maxMismatches is 0, else min(2, maxMismatches))
   *   @param {number} [options.max3PrimeMismatches] - Max edits in last 5 bp at 3' end (default: 1)
   *   @param {number} [options.minBindingTm] - Minimum predicted binding Tm (°C) for inclusion
   *   @param {string} [options.scoringMode='fast'] - 'fast' or 'thermodynamic'
   *   @param {number} [options.naConcentration=0.05] - Na⁺ concentration in M (default 50 mM)
   *   @param {number} [options.mgConcentration=0.0015] - Mg²⁺ concentration in M (default 1.5 mM)
   *   @param {number} [options.dntpConcentration=0.0006] - total dNTP concentration in M (default 0.6 mM)
   *   @param {number} [options.primerConcentration=250e-9] - Total primer concentration in M
   * @returns {Array} Array of binding site objects sorted by bindingScore (descending)
   */
  static findBindingSites(primer, template, maxMismatches = 3, options = {}) {
    if (!primer || !template) return [];

    const maxMM = maxMismatches !== undefined && maxMismatches !== null ? maxMismatches : 3;
    const maxSites = options.maxSites || 10000;
    const max3PrimeMM = Number.isFinite(options.max3PrimeMismatches) ? options.max3PrimeMismatches : 1;
    const minBindingTm = Number.isFinite(options.minBindingTm) ? options.minBindingTm : undefined;
    const scoringMode = options.scoringMode || 'fast';
    const conditions = this.resolveConditions(options);

    const pSeq = primer.toUpperCase().replace(/[^ATCG]/g, '');
    const tSeq = template.toUpperCase().replace(/[^ATCG]/g, '');
    const pRevComp = this.reverseComplement(pSeq);
    const pLen = pSeq.length;

    const hasExplicitMaxIndels = Number.isFinite(options.maxIndels);
    const requestedMaxIndels = hasExplicitMaxIndels
      ? Math.max(0, Math.floor(options.maxIndels))
      : maxMM === 0
        ? 0
        : Math.min(2, maxMM);
    const maxIndels = Math.min(requestedMaxIndels, Math.max(0, Math.floor((pLen - 4) / 2)));
    const maxTotalEdits = Math.max(maxMM, maxIndels);

    const sites = [];

    if (pLen === 0 || tSeq.length < Math.max(1, pLen - maxIndels)) return sites;

    // Fast ungapped path when indels are disabled (e.g. exact-match or maxIndels = 0).
    if (maxIndels === 0) {
      if (tSeq.length < pLen) return sites;
      return this._findUngappedBindingSites(pSeq, pRevComp, tSeq, {
        maxMM,
        maxSites,
        max3PrimeMM,
        minBindingTm,
        scoringMode,
        conditions,
      });
    }

    // Gapped + ungapped seed-and-extend path.
    return this._findGappedBindingSites(pSeq, pRevComp, tSeq, {
      maxMM,
      maxIndels,
      maxTotalEdits,
      maxSites,
      max3PrimeMM,
      minBindingTm,
      scoringMode,
      conditions,
    });
  }

  /**
   * Ungapped binding-site scan (used when maxIndels === 0).
   */
  static _findUngappedBindingSites(pSeq, pRevComp, tSeq, cfg) {
    const { maxMM, maxSites, max3PrimeMM, minBindingTm, scoringMode, conditions } = cfg;
    const pLen = pSeq.length;
    const sites = [];
    const strands = [
      { query: pSeq, label: '+' },
      { query: pRevComp, label: '-' },
    ];

    const exact = maxMM === 0;
    const lastStart = tSeq.length - pLen;
    const threePrimeStart = Math.max(0, pLen - 5);

    for (const { query, label } of strands) {
      const isReverse = label === '-';
      let start = -1;
      while (sites.length < maxSites) {
        start = exact ? tSeq.indexOf(query, start + 1) : start + 1;
        if (start < 0 || start > lastStart) break;

        let mismatches = 0;
        let threePrimeMM = 0;
        let pass = true;
        if (!exact) {
          for (let j = 0; j < pLen; j++) {
            const qIdx = isReverse ? j : pLen - 1 - j;
            if (tSeq[start + qIdx] === query[qIdx]) continue;
            mismatches++;
            const primerIdx = isReverse ? pLen - 1 - qIdx : qIdx;
            if (primerIdx >= threePrimeStart) threePrimeMM++;
            if (mismatches > maxMM || threePrimeMM > max3PrimeMM) {
              pass = false;
              break;
            }
          }
        }
        if (!pass) continue;

        const templateWindow = tSeq.substring(start, start + pLen);
        const orientedTemplate = isReverse ? this.reverseComplement(templateWindow) : templateWindow;
        const quality = this._scoreMismatchQuality(pSeq, orientedTemplate);

        // A negative 3' limit also excludes perfect matches.
        if (quality.threePrimeMismatches > max3PrimeMM) continue;

        let bindingTm = null;
        let bindingDeltaG = null;

        if (scoringMode === 'thermodynamic' || minBindingTm !== undefined) {
          const thermo = this._calculateBindingTm(pSeq, orientedTemplate, conditions);
          bindingTm = thermo.tm;
          bindingDeltaG = thermo.deltaG;
          if (minBindingTm !== undefined && bindingTm < minBindingTm) continue;
        }

        const cigar = this._buildUngappedCigar(pSeq, orientedTemplate);
        const site = {
          start,
          end: start + pLen,
          strand: label,
          mismatches,
          indels: 0,
          insertions: 0,
          deletions: 0,
          totalEdits: mismatches,
          hasIndels: false,
          sequence: templateWindow,
          primerSequence: pSeq,
          primerAlignedSequence: query,
          genomicSequence: templateWindow,
          alignedPrimer: pSeq,
          alignedTemplate: orientedTemplate,
          cigar,
          threePrimeMismatches: quality.threePrimeMismatches,
          threePrimeIndels: 0,
          terminalMismatch: quality.terminalMismatch,
          bindingScore: quality.bindingScore,
          mismatchDetails: quality.mismatchDetails,
          indelDetails: [],
        };

        if (bindingTm !== null) {
          site.bindingTm = Number(bindingTm.toFixed(1));
          site.bindingDeltaG = Number(bindingDeltaG.toFixed(2));
        }

        sites.push(site);
      }
    }

    if (sites.length >= maxSites) {
      sites.truncated = true;
      sites.totalMatchedAtLeast = maxSites;
    }

    sites.sort((a, b) => b.bindingScore - a.bindingScore);
    return sites;
  }

  /**
   * Build a CIGAR string for an ungapped equal-length alignment.
   */
  static _buildUngappedCigar(primerSeq, templateSeq) {
    let cigar = '';
    let runOp = '';
    let runLen = 0;
    for (let i = 0; i < primerSeq.length; i++) {
      const op = primerSeq[i] === templateSeq[i] ? '=' : 'X';
      if (op === runOp) {
        runLen++;
      } else {
        if (runLen > 0) cigar += `${runLen}${runOp}`;
        runOp = op;
        runLen = 1;
      }
    }
    if (runLen > 0) cigar += `${runLen}${runOp}`;
    return cigar;
  }

  /**
   * Pigeonhole seed-and-extend gapped binding-site scan.
   * Partitions the query into (maxTotalEdits + 1) seeds so any binding site within
   * the edit budget has at least one exact seed match, then verifies each candidate
   * window with affine-gap Gotoh semi-global alignment in the primer's 5'→3' frame.
   */
  static _findGappedBindingSites(pSeq, pRevComp, tSeq, cfg) {
    const { maxMM, maxIndels, maxTotalEdits, maxSites, max3PrimeMM, minBindingTm, scoringMode, conditions } = cfg;
    const pLen = pSeq.length;
    const tLen = tSeq.length;
    const strands = [
      { query: pSeq, label: '+' },
      { query: pRevComp, label: '-' },
    ];

    // Choose non-overlapping pigeonhole seeds. For very short primers on large
    // templates where exact pigeonhole seed length drops below 4, use overlapping
    // 4-mer seeds to keep whole-chromosome scans fast.
    const numSeeds = maxTotalEdits + 1;
    const rawSeedLen = Math.floor(pLen / numSeeds);
    const buildSeeds = query => {
      const seeds = [];
      if (rawSeedLen >= 4 || tLen <= 50000) {
        const sLen = Math.max(2, rawSeedLen);
        const count = Math.min(numSeeds, Math.floor(pLen / sLen));
        for (let k = 0; k < count; k++) {
          const offset = Math.floor((k * pLen) / count);
          const len = Math.min(sLen, pLen - offset);
          if (len >= 2) seeds.push({ str: query.substring(offset, offset + len), offset });
        }
      } else {
        const sLen = Math.min(pLen, 4);
        const step = Math.max(1, Math.floor((pLen - sLen) / Math.max(1, numSeeds)));
        for (let offset = 0; offset + sLen <= pLen; offset += step) {
          seeds.push({ str: query.substring(offset, offset + sLen), offset });
        }
        const lastOffset = pLen - sLen;
        if (seeds.length === 0 || seeds[seeds.length - 1].offset !== lastOffset) {
          seeds.push({ str: query.substring(lastOffset, lastOffset + sLen), offset: lastOffset });
        }
      }
      return seeds;
    };

    const byKey = new Map(); // `${strand}:${start}:${end}` -> best site
    const maxCandidatesBeforeTrim = maxSites * 4;

    for (const { query, label } of strands) {
      const isReverse = label === '-';
      const seeds = buildSeeds(query);
      const visitedStarts = new Set();

      for (const seed of seeds) {
        let pos = -1;
        while ((pos = tSeq.indexOf(seed.str, pos + 1)) !== -1) {
          const approxStart = pos - seed.offset;
          if (visitedStarts.has(approxStart)) continue;
          visitedStarts.add(approxStart);

          // Fast exact-match check before invoking DP.
          if (approxStart >= 0 && approxStart + pLen <= tLen && tSeq.startsWith(query, approxStart)) {
            if (0 <= max3PrimeMM) {
              const site = this._buildExactSite(pSeq, query, label, approxStart, {
                minBindingTm,
                scoringMode,
                conditions,
              });
              if (site) {
                const key = `${label}:${site.start}:${site.end}`;
                const existing = byKey.get(key);
                if (!existing || site.bindingScore > existing.bindingScore) {
                  byKey.set(key, site);
                }
              }
            }
            continue;
          }

          const winStart = Math.max(0, approxStart - maxIndels - 1);
          const winEnd = Math.min(tLen, approxStart + pLen + maxIndels + 1);
          if (winEnd - winStart < Math.max(1, pLen - maxIndels)) continue;

          const genomicWindow = tSeq.substring(winStart, winEnd);
          const orientedWindow = isReverse ? this.reverseComplement(genomicWindow) : genomicWindow;
          const aln = this.alignPrimerToTemplate(pSeq, orientedWindow, { semiGlobal: true });
          if (!aln) continue;

          // Reject alignments with terminal gaps (overhangs/truncations are not internal bulges).
          if (aln.hasTerminalGap) continue;
          if (aln.totalMismatches > maxMM) continue;
          if (aln.indels > maxIndels) continue;
          if (aln.totalEdits > maxTotalEdits) continue;
          if (aln.threePrimeEdits > max3PrimeMM) continue;

          // Map aligned coordinates back to 0-based half-open genomic coordinates.
          const siteStart = isReverse ? winEnd - aln.templateEnd : winStart + aln.templateStart;
          const siteEnd = isReverse ? winEnd - aln.templateStart : winStart + aln.templateEnd;
          if (siteStart < 0 || siteEnd > tLen || siteEnd <= siteStart) continue;

          let bindingTm = null;
          let bindingDeltaG = null;
          if (scoringMode === 'thermodynamic' || minBindingTm !== undefined) {
            const thermo = this._calculateGappedBindingTm(aln.alignedPrimer, aln.alignedTemplate, conditions);
            bindingTm = thermo.tm;
            bindingDeltaG = thermo.deltaG;
            if (minBindingTm !== undefined && bindingTm < minBindingTm) continue;
          }

          const templateWindow = tSeq.substring(siteStart, siteEnd);
          const site = {
            start: siteStart,
            end: siteEnd,
            strand: label,
            mismatches: aln.totalMismatches,
            indels: aln.indels,
            insertions: aln.insertions,
            deletions: aln.deletions,
            totalEdits: aln.totalEdits,
            hasIndels: aln.hasIndels,
            sequence: templateWindow,
            primerSequence: pSeq,
            primerAlignedSequence: query,
            genomicSequence: templateWindow,
            alignedPrimer: aln.alignedPrimer,
            alignedTemplate: aln.alignedTemplate,
            cigar: aln.cigar,
            threePrimeMismatches: aln.threePrimeEdits,
            threePrimeIndels: aln.threePrimeIndels,
            terminalMismatch: aln.terminalMismatch,
            bindingScore: aln.bindingScore,
            mismatchDetails: aln.mismatchDetails,
            indelDetails: aln.indelDetails,
          };

          if (bindingTm !== null) {
            site.bindingTm = Number(bindingTm.toFixed(1));
            site.bindingDeltaG = Number(bindingDeltaG.toFixed(2));
          }

          const key = `${label}:${siteStart}:${siteEnd}`;
          const existing = byKey.get(key);
          if (
            !existing ||
            site.bindingScore > existing.bindingScore ||
            (site.bindingScore === existing.bindingScore && site.indels < existing.indels)
          ) {
            byKey.set(key, site);
          }

          if (byKey.size >= maxCandidatesBeforeTrim) break;
        }
        if (byKey.size >= maxCandidatesBeforeTrim) break;
      }
    }

    // Sort best-first and suppress strictly worse gapped echoes at the same locus
    // (e.g. gap-shifted duplicates within ±maxIndels of a higher-scoring hit).
    const sorted = Array.from(byKey.values()).sort(
      (a, b) => b.bindingScore - a.bindingScore || a.totalEdits - b.totalEdits || a.indels - b.indels
    );

    const accepted = [];
    for (const candidate of sorted) {
      if (candidate.hasIndels) {
        const shadowed = accepted.some(
          kept =>
            kept.strand === candidate.strand &&
            Math.abs(kept.start - candidate.start) <= maxIndels &&
            Math.abs(kept.end - candidate.end) <= maxIndels
        );
        if (shadowed) continue;
      }
      accepted.push(candidate);
      if (accepted.length >= maxSites) break;
    }

    if (accepted.length >= maxSites && sorted.length >= maxSites) {
      accepted.truncated = true;
      accepted.totalMatchedAtLeast = maxSites;
    }

    return accepted;
  }

  /** Fast constructor for a 0-mismatch, 0-indel exact site. */
  static _buildExactSite(pSeq, query, label, start, { minBindingTm, scoringMode, conditions }) {
    const pLen = pSeq.length;
    let bindingTm = null;
    let bindingDeltaG = null;
    if (scoringMode === 'thermodynamic' || minBindingTm !== undefined) {
      const thermo = this._calculateBindingTm(pSeq, pSeq, conditions);
      bindingTm = thermo.tm;
      bindingDeltaG = thermo.deltaG;
      if (minBindingTm !== undefined && bindingTm < minBindingTm) return null;
    }
    const site = {
      start,
      end: start + pLen,
      strand: label,
      mismatches: 0,
      indels: 0,
      insertions: 0,
      deletions: 0,
      totalEdits: 0,
      hasIndels: false,
      sequence: query,
      primerSequence: pSeq,
      primerAlignedSequence: query,
      genomicSequence: query,
      alignedPrimer: pSeq,
      alignedTemplate: pSeq,
      cigar: `${pLen}=`,
      threePrimeMismatches: 0,
      threePrimeIndels: 0,
      terminalMismatch: false,
      bindingScore: 100.0,
      mismatchDetails: [],
      indelDetails: [],
    };
    if (bindingTm !== null) {
      site.bindingTm = Number(bindingTm.toFixed(1));
      site.bindingDeltaG = Number(bindingDeltaG.toFixed(2));
    }
    return site;
  }

  /**
   * Score the quality of a primer-template alignment considering position-dependent
   * mismatch penalties, consecutive mismatches, and mismatch types.
   *
   * @param {string} primerSeq - Primer sequence (5'→3'), already uppercased
   * @param {string} templateWindowSeq - Template window (same length), already uppercased
   * @returns {Object} Mismatch quality analysis
   */
  static _scoreMismatchQuality(primerSeq, templateWindowSeq) {
    const pLen = primerSeq.length;
    const mismatchPositions = [];
    const mismatchDetails = [];
    let threePrimeMismatches = 0;
    let terminalMismatch = false;

    // Identify all mismatches
    for (let j = 0; j < pLen; j++) {
      if (primerSeq[j] !== templateWindowSeq[j]) {
        const posFrom3Prime = pLen - 1 - j; // 0 = 3' terminal

        if (posFrom3Prime < 5) {
          threePrimeMismatches++;
        }
        if (posFrom3Prime === 0) {
          terminalMismatch = true;
        }

        const primerBase = primerSeq[j];
        const templateBase = templateWindowSeq[j];
        const mmType = this._classifyMismatch(primerBase, templateBase);

        mismatchPositions.push(j);
        mismatchDetails.push({
          position: j, // 0-indexed from 5' end
          posFrom3Prime: posFrom3Prime, // 0-indexed from 3' end
          primer: primerBase,
          template: templateBase,
          type: mmType,
        });
      }
    }

    // Calculate binding score (0-100)
    const bindingScore = this._calculateBindingScore(pLen, mismatchDetails, mismatchPositions);

    return {
      totalMismatches: mismatchDetails.length,
      threePrimeMismatches,
      terminalMismatch,
      consecutiveRuns: this._maxConsecutiveRun(mismatchPositions),
      mismatchPositions,
      mismatchDetails,
      bindingScore,
    };
  }

  /**
   * Calculate a composite binding score (0-100) based on:
   * - Total mismatches (30% weight)
   * - 3' end mismatches with position-dependent penalties (35% weight)
   * - Consecutive mismatch penalty (10% weight)
   * - Mismatch type penalty: transversions penalized more than transitions (25% weight)
   *
   * A perfect match scores 100. Scores below ~30 indicate very unlikely binding.
   *
   * @param {number} primerLength - Length of the primer
   * @param {Array} mismatchDetails - Array of mismatch detail objects
   * @param {Array} mismatchPositions - Array of 0-indexed mismatch positions
   * @returns {number} Binding score (0-100), rounded to 1 decimal
   */
  static _calculateBindingScore(primerLength, mismatchDetails, mismatchPositions) {
    if (mismatchDetails.length === 0) return 100.0;

    // Component 1: Total mismatch penalty (30%)
    // Each mismatch costs proportional to primer length, capped at 100% penalty
    const totalMismatchPenalty = Math.min(1.0, mismatchDetails.length / (primerLength * 0.4));

    // Component 2: Position-dependent 3' end penalty (35%)
    // Weighted sum of position penalties normalized by max possible penalty
    let positionPenaltySum = 0;
    const maxPositionPenalty = this._POSITION_WEIGHTS[0]; // worst case: terminal mismatch
    for (const mm of mismatchDetails) {
      const idx = mm.posFrom3Prime;
      const weight = idx < this._POSITION_WEIGHTS.length ? this._POSITION_WEIGHTS[idx] : this._DEFAULT_POSITION_WEIGHT;
      positionPenaltySum += weight;
    }
    const positionPenalty = Math.min(1.0, positionPenaltySum / (maxPositionPenalty * 2));

    // Component 3: Consecutive mismatch penalty (10%)
    // Consecutive mismatches create destabilizing bubbles
    const maxRun = this._maxConsecutiveRun(mismatchPositions);
    const consecutivePenalty = maxRun >= 3 ? 1.0 : maxRun >= 2 ? 0.6 : 0.0;

    // Component 4: Mismatch type penalty (25%)
    // Transversions are more destabilizing than transitions
    let typePenaltySum = 0;
    for (const mm of mismatchDetails) {
      typePenaltySum += mm.type === 'transversion' ? 1.0 : 0.6;
    }
    const typePenalty = Math.min(1.0, typePenaltySum / (primerLength * 0.3));

    // Weighted composite
    const totalPenalty =
      totalMismatchPenalty * 0.3 + positionPenalty * 0.35 + consecutivePenalty * 0.1 + typePenalty * 0.25;

    const score = Math.max(0, (1.0 - totalPenalty) * 100);
    return Number(score.toFixed(1));
  }

  /**
   * Calculate predicted binding Tm for a (possibly mismatched) primer-template duplex
   * using the nearest-neighbor thermodynamic model.
   *
   * For matched positions, Watson-Crick NN parameters are used.
   * For mismatched positions, mismatch-specific NN parameters from Allawi & SantaLucia
   * are substituted. If a specific mismatch context is not in the table, a
   * conservative average penalty is applied.
   *
   * References:
   *   - SantaLucia & Hicks (2004) Annu Rev Biophys Biomol Struct 33:415
   *   - SantaLucia (1998) PNAS 95:1460 (entropy salt correction)
   *   - von Ahsen et al. (2001) Clin Chem 47:1956 (Mg2+/dNTP → Na+-equivalent)
   * This is Primer3's default model, so Tm agrees with primer3 calc_tm.
   *
   * @param {string} primerSeq - Primer sequence (5'→3'), uppercased ATCG only
   * @param {string} templateSeq - Template window (same length), uppercased ATCG only
   * @param {Object|number} [conditions] - reaction conditions; a number is read as the
   *   legacy Na⁺ concentration (M), with `legacyPrimerConc` as the oligo concentration
   * @param {number} [legacyPrimerConc] - oligo concentration in M (legacy signature only)
   * @returns {{tm: number, deltaG: number, deltaH: number, deltaS: number}}
   */
  static _calculateBindingTm(primerSeq, templateSeq, conditions = null, legacyPrimerConc = undefined) {
    const reaction =
      typeof conditions === 'number'
        ? this.resolveConditions({ naConcentration: conditions, primerConcentration: legacyPrimerConc })
        : this.resolveConditions(conditions || {});
    const primerConc = reaction.primerConcentration;
    const R = 1.987; // gas constant in cal/(mol·K)
    const pLen = primerSeq.length;

    // Initiation parameters (SantaLucia 1998)
    // +0.2 kcal/mol ΔH, -5.6 cal/mol·K ΔS initiation for duplex
    let totalDH = 0.2;
    let totalDS = -5.6;

    // Terminal A-T penalty: +2.2 kcal/mol ΔH, +6.9 cal/mol·K ΔS per terminal A-T pair
    if (primerSeq[0] === 'A' || primerSeq[0] === 'T') {
      totalDH += 2.2;
      totalDS += 6.9;
    }
    if (primerSeq[pLen - 1] === 'A' || primerSeq[pLen - 1] === 'T') {
      totalDH += 2.2;
      totalDS += 6.9;
    }

    // Build complement map for the template (as it would pair with primer)
    const complement = { A: 'T', T: 'A', G: 'C', C: 'G' };

    for (let j = 0; j < pLen - 1; j++) {
      const primerDinuc = primerSeq[j] + primerSeq[j + 1];
      const isMismatchAt0 = primerSeq[j] !== templateSeq[j];
      const isMismatchAt1 = primerSeq[j + 1] !== templateSeq[j + 1];

      if (!isMismatchAt0 && !isMismatchAt1) {
        // Both positions match — use standard Watson-Crick NN params
        const nnKey = primerDinuc;
        const params = this._NN_MATCH_PARAMS[nnKey];
        if (params) {
          totalDH += params.dH;
          totalDS += params.dS;
        }
      } else {
        // At least one mismatch in this dinucleotide step
        // Build the mismatch lookup key: "PrimerDinuc/TemplateDinuc"
        // Template dinucleotide is read 3'→5' (antiparallel), which is the
        // complement of the template window 5'→3'
        const actualTemplate0 = complement[templateSeq[j]] || templateSeq[j];
        const actualTemplate1 = complement[templateSeq[j + 1]] || templateSeq[j + 1];
        const templateDinuc = actualTemplate0 + actualTemplate1;
        const mmKey = primerDinuc + '/' + templateDinuc;
        const mmParams = this._mismatchParams(mmKey);

        if (mmParams) {
          totalDH += mmParams.dH;
          totalDS += mmParams.dS;
        } else {
          // Fallback: average internal mismatch penalty
          // ~+1.0 kcal/mol ΔH, +1.0 cal/mol·K ΔS (destabilizing)
          totalDH += 1.0;
          totalDS += 1.0;
        }
      }
    }

    // Salt correction (SantaLucia 1998) on the Na+-equivalent of the buffer:
    // ΔS_corrected = ΔS + 0.368 × (N-1) × ln([Na⁺eq])
    const saltCorrection = 0.368 * (pLen - 1) * Math.log(this._sodiumEquivalent(reaction));
    const correctedDS = totalDS + saltCorrection;

    // Tm = ΔH / (ΔS + R × ln(C_T/x)) - 273.15, x = 4 for two different strands and
    // x = 1 (plus a -1.4 e.u. symmetry term) for a self-complementary duplex.
    const selfComplementary = primerSeq === templateSeq && primerSeq === this.reverseComplement(primerSeq);
    const symmetryDS = selfComplementary ? -1.4 : 0;
    const strandFactor = selfComplementary ? 1 : 4;
    const tm = (totalDH * 1000) / (correctedDS + symmetryDS + R * Math.log(primerConc / strandFactor)) - 273.15;

    // ΔG at 37°C
    const deltaG = totalDH - 310.15 * ((correctedDS + symmetryDS) / 1000);

    return {
      tm: Number.isFinite(tm) ? tm : 0,
      deltaG: Number.isFinite(deltaG) ? deltaG : 0,
      deltaH: totalDH,
      deltaS: correctedDS,
    };
  }

  /**
   * Classify a base mismatch as transition or transversion.
   * - Transitions: purine↔purine (A↔G) or pyrimidine↔pyrimidine (C↔T)
   *   → less destabilizing (wobble pairing possible)
   * - Transversions: purine↔pyrimidine (A↔C, A↔T, G↔C, G↔T reversed context)
   *   → more destabilizing
   *
   * @param {string} base1 - First base
   * @param {string} base2 - Second base
   * @returns {string} 'transition' or 'transversion'
   */
  static _classifyMismatch(base1, base2) {
    const purines = new Set(['A', 'G']);
    const sameClass = (purines.has(base1) && purines.has(base2)) || (!purines.has(base1) && !purines.has(base2));
    return sameClass ? 'transition' : 'transversion';
  }

  /**
   * Find the longest run of consecutive integers in a sorted array.
   * Used to detect consecutive mismatch runs (destabilizing bubbles).
   *
   * @param {Array<number>} positions - Sorted array of mismatch positions
   * @returns {number} Length of longest consecutive run (0 if empty)
   */
  static _maxConsecutiveRun(positions) {
    if (positions.length <= 1) return positions.length;

    let maxRun = 1;
    let currentRun = 1;
    for (let i = 1; i < positions.length; i++) {
      if (positions[i] === positions[i - 1] + 1) {
        currentRun++;
        if (currentRun > maxRun) maxRun = currentRun;
      } else {
        currentRun = 1;
      }
    }
    return maxRun;
  }

  /**
   * Reverse complement a DNA sequence, supporting IUPAC ambiguity codes.
   */
  static reverseComplement(dna) {
    return dna
      .split('')
      .reverse()
      .map(base => IUPAC_COMPLEMENT[base] || base)
      .join('');
  }

  // --- Internal Helpers ---

  static _findCandidatePrimers(seq, minLen, maxLen, targetTm, strictness, conditions = null) {
    return this._findCandidatePrimersEfficient(seq, minLen, maxLen, targetTm, strictness, conditions).map(cand => ({
      sequence: cand.sequence,
      startPos: cand.startPos,
      length: cand.length,
      tm: cand.tm,
      gcContent: cand.gcContent,
    }));
  }

  // ---------------------------------------------------------------------------
  // Secondary structure: hairpins, dimers, 3' end
  // ---------------------------------------------------------------------------

  /**
   * ΔG°37 limits (kcal/mol) past which a structure is flagged. A structure whose
   * stem includes the primer's 3' terminus can be extended by the polymerase, so
   * it has the stricter limit. Values follow the common IDT / Premier Biosoft
   * guidance.
   */
  static STRUCTURE_THRESHOLDS = Object.freeze({
    hairpin3Prime: -2.0,
    hairpinInternal: -3.0,
    dimer3Prime: -5.0,
    dimerInternal: -6.0,
  });

  /** Hairpin loop initiation ΔG°37 (kcal/mol), SantaLucia & Hicks (2004) Table 4. */
  static _HAIRPIN_LOOP_DG = {
    3: 3.5,
    4: 3.5,
    5: 3.3,
    6: 4.0,
    7: 4.2,
    8: 4.3,
    9: 4.5,
    10: 4.6,
    12: 5.0,
    14: 5.1,
    16: 5.3,
    18: 5.5,
    20: 5.7,
    25: 6.1,
    30: 6.3,
  };

  /** Bimolecular duplex initiation ΔG°37 and terminal A·T penalty (SantaLucia & Hicks 2004). */
  static _DUPLEX_INIT_DG = 1.96;
  static _TERMINAL_AT_DG = 0.05;
  /**
   * Mean stabilisation (kcal/mol) a helix end gains from a neighbouring unpaired
   * nucleotide (dangling end or terminal mismatch). The per-context tables are not
   * modelled; this single value was calibrated so the median hairpin/dimer ΔG
   * matches Primer3's thermodynamic alignment on random 18–30-mers.
   */
  static _HELIX_END_DG = -0.8;
  static _WATSON_CRICK = { A: 'T', T: 'A', G: 'C', C: 'G' };

  static _cleanSequence(sequence) {
    return String(sequence || '')
      .toUpperCase()
      .replace(/[^ATCG]/g, '');
  }

  /** ΔG°37 of one Watson–Crick stack, with a per-stack entropy salt term. */
  static _stackDeltaG(dinucleotide, saltEntropyPerStack = 0) {
    const params = this._NN_MATCH_PARAMS[dinucleotide];
    if (!params) return 0;
    return params.dH - 310.15 * ((params.dS + saltEntropyPerStack) / 1000);
  }

  static _saltEntropyPerStack(conditions) {
    return 0.368 * Math.log(this._sodiumEquivalent(this.resolveConditions(conditions || {})));
  }

  static _terminalPenalty(base) {
    return base === 'A' || base === 'T' ? this._TERMINAL_AT_DG : 0;
  }

  /** Hairpin loop ΔG°37, extrapolated beyond the table with Jacobson–Stockmayer. */
  static _hairpinLoopDeltaG(loopLength) {
    const table = this._HAIRPIN_LOOP_DG;
    if (table[loopLength] !== undefined) return table[loopLength];
    const sizes = Object.keys(table)
      .map(Number)
      .sort((a, b) => a - b);
    let reference = sizes[0];
    for (const size of sizes) {
      if (size <= loopLength) reference = size;
    }
    return table[reference] + 2.44 * 0.0019872 * 310.15 * Math.log(loopLength / reference);
  }

  /**
   * Most stable single hairpin (perfect Watson–Crick stem of ≥3 bp closing a loop
   * of ≥3 nt). ΔG°37 = stem stacks + loop initiation + terminal A·T penalty.
   *
   * @returns {null|{deltaG:number, stemLength:number, loopLength:number, start:number,
   *   end:number, involves3Prime:boolean, flagged:boolean, dotBracket:string}}
   *   `start`/`end` are 0-based indices of the outer stem pair.
   */
  static calculateHairpin(sequence, options = {}) {
    const seq = this._cleanSequence(sequence);
    const n = seq.length;
    const minStem = 3;
    const minLoop = 3;
    if (n < 2 * minStem + minLoop || n > 200) return null;

    const wc = this._WATSON_CRICK;
    const salt = this._saltEntropyPerStack(options);
    let best = null;

    for (let i = 0; i < n; i++) {
      for (let j = n - 1; j - i + 1 >= 2 * minStem + minLoop; j--) {
        if (wc[seq[i]] !== seq[j]) continue;
        // Only start at an outer pair that cannot extend outward; the inner
        // sub-stems are visited while the stem grows below.
        if (i > 0 && j < n - 1 && wc[seq[i - 1]] === seq[j + 1]) continue;

        let stemDeltaG = this._terminalPenalty(seq[i]);
        for (let pairs = 1; ; pairs++) {
          const loopLength = j - i - 2 * pairs + 1;
          if (loopLength < minLoop) break;
          if (pairs > 1) {
            stemDeltaG += this._stackDeltaG(seq[i + pairs - 2] + seq[i + pairs - 1], salt);
          }
          if (pairs >= minStem) {
            const outerFlanked = i > 0 || j < n - 1;
            const deltaG =
              stemDeltaG +
              this._hairpinLoopDeltaG(loopLength) +
              this._HELIX_END_DG + // loop-closing pair always faces the loop
              (outerFlanked ? this._HELIX_END_DG : 0);
            if (!best || deltaG < best.deltaG) {
              best = { deltaG, stemLength: pairs, loopLength, start: i, end: j };
            }
          }
          const nextLoop = j - i - 2 * (pairs + 1) + 1;
          if (nextLoop < minLoop || wc[seq[i + pairs]] !== seq[j - pairs]) break;
        }
      }
    }

    if (!best) return null;
    const involves3Prime = best.end === n - 1;
    const limit = involves3Prime ? this.STRUCTURE_THRESHOLDS.hairpin3Prime : this.STRUCTURE_THRESHOLDS.hairpinInternal;
    const dotBracket = Array.from({ length: n }, (_, index) => {
      if (index >= best.start && index < best.start + best.stemLength) return '(';
      if (index <= best.end && index > best.end - best.stemLength) return ')';
      return '.';
    }).join('');
    return {
      deltaG: Number(best.deltaG.toFixed(2)),
      stemLength: best.stemLength,
      loopLength: best.loopLength,
      start: best.start,
      end: best.end,
      involves3Prime,
      flagged: best.deltaG < limit,
      dotBracket,
    };
  }

  /**
   * Most stable dimer between two oligos (self-dimer when both are the same).
   * Strands are aligned antiparallel at every offset; each contiguous run of
   * Watson–Crick pairs is scored as initiation + stacks + terminal A·T penalties.
   *
   * @returns {null|{deltaG:number, length:number, involves3Prime:boolean,
   *   flagged:boolean, alignment:string[]}} `alignment` is three display lines.
   */
  static calculateDimer(sequenceA, sequenceB = sequenceA, options = {}) {
    const a = this._cleanSequence(sequenceA);
    const b = this._cleanSequence(sequenceB);
    if (a.length < 2 || b.length < 2 || a.length > 300 || b.length > 300) return null;

    const wc = this._WATSON_CRICK;
    const salt = this._saltEntropyPerStack(options);
    const bReversed = b.split('').reverse().join(''); // 3'→5'
    let best = null;

    // a[i] faces bReversed[i - shift]. Walk each diagonal and score every segment
    // that starts and ends on a Watson–Crick pair; single internal mismatches are
    // bridged with the Allawi & SantaLucia mismatch stacks, two in a row end it.
    const isPair = (i, shift) => wc[a[i]] === bReversed[i - shift];
    const stepDeltaG = (x, shift) => {
      const p0 = isPair(x, shift);
      const p1 = isPair(x + 1, shift);
      if (p0 && p1) return this._stackDeltaG(a[x] + a[x + 1], salt);
      if (!p0 && !p1) return null;
      const params = this._mismatchParams(`${a[x]}${a[x + 1]}/${bReversed[x - shift]}${bReversed[x + 1 - shift]}`);
      if (!params) return null;
      return params.dH - 310.15 * ((params.dS + salt) / 1000);
    };

    for (let shift = -(bReversed.length - 1); shift <= a.length - 1; shift++) {
      const first = Math.max(0, shift);
      const last = Math.min(a.length - 1, bReversed.length - 1 + shift);
      for (let runStart = first; runStart < last; runStart++) {
        if (!isPair(runStart, shift)) continue;
        let sum = 0;
        for (let x = runStart; x < last; x++) {
          const step = stepDeltaG(x, shift);
          if (step === null) break;
          sum += step;
          const runEnd = x + 1;
          if (!isPair(runEnd, shift)) continue;
          const startFlanked = runStart > 0 || runStart - shift > 0;
          const endFlanked = runEnd < a.length - 1 || runEnd - shift < bReversed.length - 1;
          const deltaG =
            this._DUPLEX_INIT_DG +
            sum +
            this._terminalPenalty(a[runStart]) +
            this._terminalPenalty(a[runEnd]) +
            (startFlanked ? this._HELIX_END_DG : 0) +
            (endFlanked ? this._HELIX_END_DG : 0);
          if (!best || deltaG < best.deltaG) best = { deltaG, runStart, runEnd, shift };
        }
      }
    }

    if (!best) return null;
    const { runStart, runEnd, shift } = best;
    // a's 3' end is its last base; b's 3' end is bReversed[0].
    const involves3Prime = runEnd === a.length - 1 || runStart - shift === 0;
    const limit = involves3Prime ? this.STRUCTURE_THRESHOLDS.dimer3Prime : this.STRUCTURE_THRESHOLDS.dimerInternal;

    const padA = Math.max(0, -shift);
    const padB = Math.max(0, shift);
    let bars = ' '.repeat(padA + runStart);
    for (let i = runStart; i <= runEnd; i++) bars += wc[a[i]] === bReversed[i - shift] ? '|' : ' ';
    return {
      deltaG: Number(best.deltaG.toFixed(2)),
      length: runEnd - runStart + 1,
      involves3Prime,
      flagged: best.deltaG < limit,
      alignment: [`5' ${' '.repeat(padA)}${a} 3'`, `   ${bars}`, `3' ${' '.repeat(padB)}${bReversed} 5'`],
    };
  }

  /**
   * ΔG°37 (1 M Na⁺, Primer3 convention) of the duplex formed by the 3'-terminal
   * pentamer: how tightly the 3' end holds on its own. Very stable ends tolerate
   * internal mismatches and so prime off-target.
   */
  static calculateThreePrimeStability(sequence, bases = 5) {
    const seq = this._cleanSequence(sequence);
    if (seq.length < bases) return null;
    const end = seq.slice(-bases);
    let deltaG = this._DUPLEX_INIT_DG + this._terminalPenalty(end[0]) + this._terminalPenalty(end[end.length - 1]);
    for (let i = 0; i < end.length - 1; i++) deltaG += this._stackDeltaG(end[i] + end[i + 1]);
    return { deltaG: Number(deltaG.toFixed(2)), sequence: end };
  }

  /** Number of G/C among the 3'-terminal five bases. */
  static _threePrimeGcCount(sequence, bases = 5) {
    const end = this._cleanSequence(sequence).slice(-bases);
    return (end.match(/[GC]/g) || []).length;
  }

  /** Longest mononucleotide run and longest dinucleotide repeat (in repeat units). */
  static findRepeats(sequence) {
    const seq = this._cleanSequence(sequence);
    let longestRun = { base: '', length: 0 };
    for (let i = 0; i < seq.length; ) {
      let j = i;
      while (j < seq.length && seq[j] === seq[i]) j++;
      if (j - i > longestRun.length) longestRun = { base: seq[i], length: j - i };
      i = j;
    }
    let longestDinucleotide = { unit: '', repeats: 0 };
    for (let i = 0; i + 1 < seq.length; i++) {
      const unit = seq.slice(i, i + 2);
      if (unit[0] === unit[1]) continue;
      let repeats = 1;
      while (seq.slice(i + repeats * 2, i + repeats * 2 + 2) === unit) repeats++;
      if (repeats > longestDinucleotide.repeats) longestDinucleotide = { unit, repeats };
    }
    return { longestRun, longestDinucleotide };
  }

  /** Default thresholds for assessPrimerQuality(); override per call with `profile`. */
  static QUALITY_PROFILE = Object.freeze({
    tm: { optimal: [55, 65], acceptable: [50, 70] },
    gcContent: { optimal: [40, 60], acceptable: [30, 70] },
    length: { optimal: [18, 25], acceptable: [15, 30] },
    gcClamp: { optimal: [1, 3], acceptable: [1, 3] },
    maxMononucleotideRun: 4,
    maxDinucleotideRepeats: 4,
  });

  /**
   * One-stop primer QC used by the Primer Details panel. A 5' tail does not anneal
   * in the first cycles, so Tm, GC%, length and the 3' checks describe the
   * annealing region; hairpin and dimer checks use the full oligo because the
   * tail can still fold back or pair.
   *
   * @param {string} sequence - full oligo 5'→3' (including any 5' tail)
   * @param {Object} [options] - { fivePrimeTail, conditions, profile }
   */
  static assessPrimerQuality(sequence, options = {}) {
    const full = this._cleanSequence(sequence);
    if (!full) return null;
    const tail = this._cleanSequence(options.fivePrimeTail || '');
    const tailLength = tail && full.startsWith(tail) && tail.length < full.length ? tail.length : 0;
    const anneal = full.slice(tailLength);
    const conditions = this.resolveConditions(options.conditions || {});
    const profile = { ...this.QUALITY_PROFILE, ...(options.profile || {}) };

    const gcContent = ((anneal.match(/[GC]/g) || []).length / anneal.length) * 100;
    const tm = this.calculateTm(anneal, conditions);
    const fullTm = tailLength ? this.calculateTm(full, conditions) : null;
    const hairpin = this.calculateHairpin(full, conditions);
    const selfDimer = this.calculateDimer(full, full, conditions);
    const threePrimeStability = this.calculateThreePrimeStability(anneal);
    const gcClampCount = this._threePrimeGcCount(anneal);
    const repeats = this.findRepeats(anneal);

    const grade = (value, range) => {
      if (value >= range.optimal[0] && value <= range.optimal[1]) return 'good';
      if (value >= range.acceptable[0] && value <= range.acceptable[1]) return 'acceptable';
      return 'warning';
    };
    const fmtRange = (range, unit) => `${range[0]}–${range[1]}${unit}`;
    const checks = [];

    const tmStatus = grade(tm, profile.tm);
    checks.push({
      id: 'tm',
      label: tailLength ? 'Tm (annealing)' : 'Tm',
      value: tm,
      status: tmStatus,
      message:
        tmStatus === 'good'
          ? `Optimal (${fmtRange(profile.tm.optimal, ' °C')})`
          : tmStatus === 'acceptable'
            ? 'Acceptable'
            : tm < profile.tm.optimal[0]
              ? 'Low — may not anneal'
              : 'High — risk of mispriming',
    });

    const gcStatus = grade(gcContent, profile.gcContent);
    checks.push({
      id: 'gc',
      label: 'GC content',
      value: gcContent,
      status: gcStatus,
      message:
        gcStatus === 'good'
          ? `Optimal (${fmtRange(profile.gcContent.optimal, '%')})`
          : gcStatus === 'acceptable'
            ? 'Acceptable'
            : gcContent < profile.gcContent.optimal[0]
              ? 'AT-rich'
              : 'GC-rich',
    });

    const lengthStatus = grade(anneal.length, profile.length);
    checks.push({
      id: 'length',
      label: tailLength ? 'Length (annealing)' : 'Length',
      value: anneal.length,
      status: lengthStatus,
      message:
        lengthStatus === 'good'
          ? `Optimal (${fmtRange(profile.length.optimal, ' nt')})`
          : lengthStatus === 'acceptable'
            ? 'Acceptable'
            : anneal.length < profile.length.optimal[0]
              ? 'Too short'
              : 'Too long',
    });

    const clampStatus = grade(gcClampCount, profile.gcClamp);
    checks.push({
      id: 'gcClamp',
      label: "3' GC clamp",
      value: gcClampCount,
      status: clampStatus,
      message:
        gcClampCount === 0
          ? "No G/C in the last 5 bases — weak 3' end"
          : gcClampCount > profile.gcClamp.optimal[1]
            ? `${gcClampCount} G/C in the last 5 bases — mispriming risk`
            : `${gcClampCount} G/C in the last 5 bases`,
    });

    if (threePrimeStability) {
      checks.push({
        id: 'threePrimeStability',
        label: "3' end ΔG",
        value: threePrimeStability.deltaG,
        status: 'info',
        message: `Last 5 bases ${threePrimeStability.sequence}`,
      });
    }

    const structureCheck = (id, label, structure, describe) => {
      if (!structure) {
        checks.push({ id, label, value: null, status: 'good', message: 'None detected' });
        return;
      }
      checks.push({
        id,
        label,
        value: structure.deltaG,
        status: structure.flagged ? 'warning' : 'good',
        message: describe(structure),
        structure,
      });
    };
    structureCheck('hairpin', 'Hairpin', hairpin, h =>
      h.flagged
        ? `${h.stemLength} bp stem, ${h.loopLength} nt loop${h.involves3Prime ? " at the 3' end" : ''}`
        : 'Weak — not expected to form'
    );
    structureCheck('selfDimer', 'Self-dimer', selfDimer, d =>
      d.flagged ? `${d.length} bp${d.involves3Prime ? " involving the 3' end" : ''}` : 'Weak — not expected to form'
    );

    const run = repeats.longestRun;
    const di = repeats.longestDinucleotide;
    const runBad = run.length > profile.maxMononucleotideRun;
    const diBad = di.repeats > profile.maxDinucleotideRepeats;
    checks.push({
      id: 'repeats',
      label: 'Runs / repeats',
      value: Math.max(run.length, di.repeats),
      status: runBad || diBad ? 'warning' : 'good',
      message:
        runBad || diBad
          ? [runBad ? `${run.base} run of ${run.length}` : '', diBad ? `${di.unit} × ${di.repeats}` : '']
              .filter(Boolean)
              .join(', ')
          : `No run > ${profile.maxMononucleotideRun} nt or repeat > ${profile.maxDinucleotideRepeats}×`,
    });

    const statuses = checks.map(check => check.status);
    const overall = statuses.includes('warning') ? 'warning' : statuses.includes('acceptable') ? 'acceptable' : 'good';

    return {
      sequence: full,
      annealingSequence: anneal,
      tailLength,
      length: full.length,
      annealingLength: anneal.length,
      tm: Number(tm.toFixed(2)),
      fullTm: fullTm === null ? null : Number(fullTm.toFixed(2)),
      gcContent: Number(gcContent.toFixed(2)),
      hairpin,
      selfDimer,
      threePrimeStability,
      gcClampCount,
      repeats,
      conditions,
      conditionsLabel: this.describeConditions(conditions),
      checks,
      overall,
    };
  }

  /**
   * Design cloning primers with 5' tails (restriction sites + protective bases,
   * Gibson/NEBuilder/In-Fusion homology arms, Golden Gate Type IIS adapters,
   * Gateway attB1/attB2 adapters, or site-directed mutagenesis primers).
   *
   * Evaluates Tm on the annealing region and hairpin/dimer/secondary structure on
   * the FULL oligo (5' tail + annealing core), returning ranked topN candidates.
   */
  static designCloningPrimers(insertSequence, options = {}) {
    const seq = this._cleanSequence(insertSequence);
    if (seq.length < 36) {
      throw new Error('Insert sequence must be at least 36 bp to design cloning primers.');
    }

    const method = String(options.method || 'restriction').toLowerCase();
    const conditions = this.resolveConditions(options.conditions || options);
    const targetTm = Number.isFinite(options.targetTm) ? options.targetTm : 60.0;
    const minAnnealLen = Number.isFinite(options.minPrimerLength) ? Math.floor(options.minPrimerLength) : 18;
    const maxAnnealLen = Number.isFinite(options.maxPrimerLength) ? Math.floor(options.maxPrimerLength) : 28;
    const topN = Number.isFinite(options.topN) ? Math.max(1, Math.min(20, Math.floor(options.topN))) : 5;
    const excludePairs = new Set(Array.isArray(options.excludePairKeys) ? options.excludePairKeys : []);
    const hasNum = v => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
    const clampLen = hasNum(options.clampLength) ? Math.max(0, Math.min(12, Math.floor(Number(options.clampLength)))) : null;
    const neutralClampPool = 'GCATGCATAGTC';
    const protectiveBases = options.protectiveBases || neutralClampPool.slice(0, clampLen ?? 4);

    let fwdTail = this._cleanSequence(options.forwardTail || '');
    let revTail = this._cleanSequence(options.reverseTail || '');
    const framePad5p = this._cleanSequence(options.framePad5p || '');
    const framePad3p = this._cleanSequence(options.framePad3p || '');

    const resolveClamp = (explicitClamp, fallbackLen = 4) => {
      if (typeof explicitClamp === 'string' && explicitClamp.trim()) {
        return this._cleanSequence(explicitClamp);
      }
      const len = clampLen !== null ? clampLen : fallbackLen;
      return neutralClampPool.slice(0, Math.max(0, Math.min(12, len)));
    };

    if (method === 'restriction' && !fwdTail && !revTail) {
      const leftRec = this._cleanSequence(options.leftRecognition || '');
      const rightRec = this._cleanSequence(options.rightRecognition || '');
      const leftClampLen = hasNum(options.leftClampLength) ? Number(options.leftClampLength) : clampLen ?? 4;
      const rightClampLen = hasNum(options.rightClampLength) ? Number(options.rightClampLength) : clampLen ?? 4;
      const leftClamp = resolveClamp(options.clampBases, leftClampLen);
      const rightClamp = resolveClamp(options.clampBases, rightClampLen);
      if (leftRec) fwdTail = leftClamp + leftRec + framePad5p;
      if (rightRec) revTail = rightClamp + this.reverseComplement(rightRec) + framePad3p;
    } else if (method === 'golden_gate' && !fwdTail && !revTail) {
      const clamp = resolveClamp(options.clampBases, clampLen ?? 4);
      const rec = this._cleanSequence(options.typeIIsRecognition || 'GGTCTC');
      const spacerLen = hasNum(options.spacerLength) ? Math.max(0, Math.floor(Number(options.spacerLength))) : null;
      const spacerPool = 'ACGTACGT';
      const spacer =
        typeof options.spacer === 'string' && options.spacer.length > 0
          ? this._cleanSequence(options.spacer)
          : spacerLen !== null
            ? spacerPool.slice(0, spacerLen)
            : 'A';
      const leftOh = this._cleanSequence(options.leftOverhang || 'GGAG');
      const rightOh = this._cleanSequence(options.rightOverhang || 'CGCT');
      fwdTail = clamp + rec + spacer + leftOh + framePad5p;
      revTail = clamp + rec + spacer + this.reverseComplement(rightOh) + framePad3p;
    } else if (method === 'gateway' && !fwdTail && !revTail) {
      fwdTail = 'GGGGACAAGTTTGTACAAAAAAGCAGGCT' + framePad5p;
      revTail = 'GGGGACCACTTTGTACAAGAAAGCTGGGT' + framePad3p;
    } else if (['gibson', 'nebuilder', 'in_fusion', 'overlap_pcr'].includes(method)) {
      if (!fwdTail && options.vectorLeftFlank) {
        fwdTail = this._cleanSequence(options.vectorLeftFlank) + framePad5p;
      }
      if (!revTail && options.vectorRightFlank) {
        revTail = this.reverseComplement(this._cleanSequence(options.vectorRightFlank)) + framePad3p;
      }
    }

    // Generate terminal annealing candidates at exact 5' and 3' ends of insert
    const buildEndCandidates = (isForward, tail) => {
      const cands = [];
      for (let len = minAnnealLen; len <= Math.min(maxAnnealLen, seq.length); len++) {
        const anneal = isForward ? seq.slice(0, len) : this.reverseComplement(seq.slice(seq.length - len));
        const full = tail + anneal;
        const tm = this.calculateTm(anneal, conditions);
        const fullTm = tail ? this.calculateTm(full, conditions) : tm;
        const gcContent = Number((((anneal.match(/[GC]/g) || []).length / anneal.length) * 100).toFixed(2));
        const hairpin = this.calculateHairpin(full, conditions);
        const selfDimer = this.calculateDimer(full, full, conditions);
        const threePrimeStability = this.calculateThreePrimeStability(anneal);
        const repeats = this.findRepeats(anneal);
        const gcClamp = this._threePrimeGcCount(anneal);

        let penalty = Math.abs(tm - targetTm);
        if (gcContent < 40 || gcContent > 60) penalty += Math.min(Math.abs(gcContent - 40), Math.abs(gcContent - 60)) * 0.25;
        if (gcClamp === 0) penalty += 1.5;
        if (gcClamp >= 4) penalty += 2.0;
        if (hairpin?.flagged) penalty += hairpin.involves3Prime ? 10 : 4;
        if (selfDimer?.flagged) penalty += selfDimer.involves3Prime ? 10 : 3.5;
        if (repeats.longestRun.length > 4) penalty += 2.5;
        if (full.length > 60) penalty += (full.length - 60) * 0.2;

        cands.push({
          sequence: full,
          annealingSequence: anneal,
          fivePrimeTail: tail,
          length: full.length,
          annealingLength: anneal.length,
          tm: Number(tm.toFixed(2)),
          fullTm: Number(fullTm.toFixed(2)),
          gcContent,
          hairpin,
          selfDimer,
          threePrimeStability,
          gcClampCount: gcClamp,
          repeats,
          penalty: Number(penalty.toFixed(3)),
        });
      }
      return cands.sort((a, b) => a.penalty - b.penalty);
    };

    const rawFwdCands = buildEndCandidates(true, fwdTail);
    const rawRevCands = buildEndCandidates(false, revTail);
    const endCap =
      hasNum(options.maxEndCandidates) && Number(options.maxEndCandidates) > 0
        ? Math.floor(Number(options.maxEndCandidates))
        : null;
    const fwdCands = endCap ? rawFwdCands.slice(0, endCap) : rawFwdCands;
    const revCands = endCap ? rawRevCands.slice(0, endCap) : rawRevCands;
    const warnTmDiffLimit =
      hasNum(options.maxTmDiffC) && Number(options.maxTmDiffC) > 0 ? Number(options.maxTmDiffC) : 3.0;
    const failTmDiffLimit = Math.max(warnTmDiffLimit + 2, 6.0);
    const pairs = [];

    for (const f of fwdCands) {
      for (const r of revCands) {
        const key = `${f.sequence}|${r.sequence}`;
        if (excludePairs.has(key)) continue;
        const tmDiff = Number(Math.abs(f.tm - r.tm).toFixed(2));
        const heteroDimer = this.calculateDimer(f.sequence, r.sequence, conditions);
        let pairPenalty = f.penalty + r.penalty + tmDiff * 1.2;
        if (tmDiff > failTmDiffLimit) {
          pairPenalty += 40 + (tmDiff - failTmDiffLimit) * 15;
        } else if (tmDiff > warnTmDiffLimit) {
          pairPenalty += (tmDiff - warnTmDiffLimit) * 8;
        }
        if (heteroDimer?.flagged) pairPenalty += heteroDimer.involves3Prime ? 14 : 5;
        const pcrProto = options.pcrProtocol || options.protocol || null;
        const recommendedTa = pcrProto
          ? this.calculateRecommendedTa(f.tm, r.tm, pcrProto)
          : Number((Math.min(f.tm, r.tm) - 3).toFixed(1));
        pairs.push({
          method,
          forward: f,
          reverse: r,
          tmDifference: tmDiff,
          recommendedTa,
          expectedAmpliconLength: fwdTail.length + seq.length + revTail.length,
          heteroDimer,
          designScore: Number(pairPenalty.toFixed(3)),
          conditions,
        });
      }
    }

    pairs.sort((a, b) => a.designScore - b.designScore);
    return {
      method,
      best: pairs[0] || null,
      candidates: pairs.slice(0, topN),
      protectiveBasesUsed: protectiveBases,
    };
  }

  /**
   * Design site-directed mutagenesis (SDM) primer pairs supporting both:
   *  - 'back_to_back' (Q5 SDM / Mut Express II: 5'-tail mutation + 18-28 nt annealing)
   *  - 'complementary_overlapping' (QuikChange Lightning: 25-45 nt complementary primers
   *    centered on the mutation with >=10 nt flanking match on both sides)
   */
  static designMutagenesisPrimers(templateSequence, {
    position,
    length = 1,
    replacement = '',
    primerStyle = 'back_to_back',
    targetTm = null,
    minAnnealingLength = null,
    maxAnnealingLength = null,
    conditions = null,
    topN = 12,
  } = {}) {
    const seq = this._cleanSequence(templateSequence);
    const n = seq.length;
    if (n < 60) throw new Error('Circular template must be at least 60 bp for mutagenesis primer design.');
    const pos0 = ((Math.floor(Number(position)) - 1) % n + n) % n;
    const delLen = Math.max(0, Math.floor(Number(length) || 0));
    const rep = this._cleanSequence(replacement || '');
    const style = String(primerStyle || 'back_to_back').toLowerCase();
    const resolvedConditions = this.resolveConditions(conditions || {});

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

    const candidates = [];

    const hasNum = v => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
    if (style === 'complementary_overlapping' || style === 'overlapping' || style === 'quikchange') {
      const effTargetTm = hasNum(targetTm) ? Number(targetTm) : 78.0;
      const minLen = hasNum(minAnnealingLength) ? Math.max(21, Math.floor(Number(minAnnealingLength))) : 25;
      const maxLen = hasNum(maxAnnealingLength) ? Math.max(minLen, Math.floor(Number(maxAnnealingLength))) : 45;
      const origSlice = sliceCircular(pos0, pos0 + delLen);
      let mismatches = Math.abs(rep.length - delLen);
      for (let i = 0; i < Math.min(rep.length, origSlice.length); i++) {
        if (rep[i] !== origSlice[i]) mismatches += 1;
      }

      for (let leftFlankLen = 10; leftFlankLen <= 22; leftFlankLen++) {
        for (let rightFlankLen = 10; rightFlankLen <= 22; rightFlankLen++) {
          const totalLen = leftFlankLen + rep.length + rightFlankLen;
          if (totalLen < minLen || totalLen > maxLen) continue;
          const leftFlank = sliceCircular(pos0 - leftFlankLen, pos0);
          const rightFlank = sliceCircular(pos0 + delLen, pos0 + delLen + rightFlankLen);
          const fwdSeq = leftFlank + rep + rightFlank;
          const revSeq = this.reverseComplement(fwdSeq);
          const gcPct = Number((((fwdSeq.match(/[GC]/g) || []).length / fwdSeq.length) * 100).toFixed(1));
          const mismatchPct = (mismatches / fwdSeq.length) * 100;
          // Agilent QuikChange empirical formula: Tm = 81.5 + 0.41(%GC) - 675/N - %mismatch
          const qcTm = Number((81.5 + 0.41 * gcPct - 675 / fwdSeq.length - mismatchPct).toFixed(2));
          const nnTm = Number(this.calculateTm(fwdSeq, resolvedConditions).toFixed(2));
          const hpF = this.calculateHairpin(fwdSeq, resolvedConditions);
          const hpR = this.calculateHairpin(revSeq, resolvedConditions);
          const symmetryPen = Math.abs(leftFlankLen - rightFlankLen) * 0.4;
          const gcClampBonus = (/[GC]$/.test(fwdSeq) ? 0 : 1.5) + (/[GC]$/.test(revSeq) ? 0 : 1.5);
          let pen =
            Math.abs(qcTm - effTargetTm) +
            (qcTm < 75 ? (75 - qcTm) * 1.5 : 0) +
            symmetryPen +
            gcClampBonus +
            (gcPct < 40 ? (40 - gcPct) * 0.3 : gcPct > 65 ? (gcPct - 65) * 0.3 : 0);
          if (hpF?.flagged) pen += hpF.involves3Prime ? 10 : 3;
          if (hpR?.flagged) pen += hpR.involves3Prime ? 10 : 3;

          candidates.push({
            style: 'complementary_overlapping',
            forward: {
              sequence: fwdSeq,
              annealingSequence: fwdSeq,
              fivePrimeTail: '',
              length: fwdSeq.length,
              tm: qcTm,
              nnTm,
              gcContent: gcPct,
            },
            reverse: {
              sequence: revSeq,
              annealingSequence: revSeq,
              fivePrimeTail: '',
              length: revSeq.length,
              tm: qcTm,
              nnTm,
              gcContent: gcPct,
            },
            tmDifference: 0,
            recommendedTa: 60.0,
            heteroDimer: null, // Intentionally fully complementary in QuikChange
            designScore: Number(pen.toFixed(3)),
          });
        }
      }
    } else {
      const effTargetTm = hasNum(targetTm) ? Number(targetTm) : 62.0;
      const minLen = hasNum(minAnnealingLength) ? Math.max(15, Math.floor(Number(minAnnealingLength))) : 18;
      const maxLen = hasNum(maxAnnealingLength) ? Math.max(minLen, Math.floor(Number(maxAnnealingLength))) : 28;

      for (let fl = minLen; fl <= maxLen; fl++) {
        const rightAnneal = sliceCircular(pos0 + delLen, pos0 + delLen + fl);
        const fwdSeq = rep + rightAnneal;
        const fwdTm = Number(this.calculateTm(rightAnneal, resolvedConditions).toFixed(2));
        const fwdHp = this.calculateHairpin(fwdSeq, resolvedConditions);
        const fwdGc = Number((((rightAnneal.match(/[GC]/g) || []).length / rightAnneal.length) * 100).toFixed(1));
        for (let rl = minLen; rl <= maxLen; rl++) {
          const leftAnnealTop = sliceCircular(pos0 - rl, pos0);
          const revSeq = this.reverseComplement(leftAnnealTop);
          const revTm = Number(this.calculateTm(revSeq, resolvedConditions).toFixed(2));
          const revHp = this.calculateHairpin(revSeq, resolvedConditions);
          const revGc = Number((((revSeq.match(/[GC]/g) || []).length / revSeq.length) * 100).toFixed(1));
          const hetero = this.calculateDimer(fwdSeq, revSeq, resolvedConditions);
          const tmDiff = Number(Math.abs(fwdTm - revTm).toFixed(2));
          let pen =
            Math.abs(fwdTm - effTargetTm) +
            Math.abs(revTm - effTargetTm) +
            tmDiff * 1.5 +
            (hetero?.flagged ? (hetero.involves3Prime ? 15 : 5) : 0) +
            (fwdHp?.flagged ? (fwdHp.involves3Prime ? 12 : 3) : 0) +
            (revHp?.flagged ? (revHp.involves3Prime ? 12 : 3) : 0);

          candidates.push({
            style: 'back_to_back',
            forward: {
              sequence: fwdSeq,
              annealingSequence: rightAnneal,
              fivePrimeTail: rep,
              length: fwdSeq.length,
              tm: fwdTm,
              gcContent: fwdGc,
            },
            reverse: {
              sequence: revSeq,
              annealingSequence: revSeq,
              fivePrimeTail: '',
              length: revSeq.length,
              tm: revTm,
              gcContent: revGc,
            },
            tmDifference: tmDiff,
            recommendedTa: Number((Math.min(fwdTm, revTm) - 2).toFixed(1)),
            heteroDimer: hetero,
            designScore: Number(pen.toFixed(3)),
          });
        }
      }
    }

    candidates.sort((a, b) => a.designScore - b.designScore);
    return {
      style: candidates[0]?.style || style,
      best: candidates[0] || null,
      candidates: candidates.slice(0, Math.max(1, Math.min(50, Math.floor(Number(topN) || 12)))),
    };
  }

  /** @deprecated Boolean view of calculateHairpin(); kept for older callers. */
  static _checkHairpinPotential(seq) {
    return Boolean(this.calculateHairpin(seq)?.flagged);
  }
}

// Export for Node.js (MCP server) or make available globally for browser (ChatManager)
if (typeof module !== 'undefined' && module.exports) {
  module.exports = PrimerDesigner;
}
if (typeof window !== 'undefined') {
  window.PrimerDesigner = PrimerDesigner;
}

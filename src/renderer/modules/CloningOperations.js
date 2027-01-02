'use strict';

/**
 * CloningOperations - Unified in-silico molecular cloning simulation engine.
 *
 * Pure sequence algebra with no DOM or direct genome-browser mutation. Every
 * method reads the sequences/features it is handed and returns a NEW derived
 * product with preserved annotations, thermodynamic metadata, and structured
 * risk diagnostics.
 *
 * Supported reactions:
 *   - restriction_insertion (single-enzyme, double-enzyme, compatible-end / isocaudomer, circular & linear)
 *   - golden_gate (Type IIS multi-part scarless assembly with auto-ordering & overhang fidelity checks)
 *   - linear_ligation (blunt or sticky-end multi-fragment ligation)
 *   - pcr (convergent amplification with full multi-amplicon, off-target, self-priming & thermodynamic QC)
 *   - overlap_pcr / gibson / nebuilder / in_fusion (overlap-based assembly with auto-ordering, Tm/hairpin QC & feature carryover)
 *   - mutagenesis (site edit, back-to-back Q5 SDM primers, overlapping QuikChange SDM primers)
 *   - gateway (BP & LR recombination with feature preservation)
 *   - ta_gc / topo (TA/GC/TOPO overhang & blunt cloning with directionality reporting)
 *   - anneal (oligo annealing with exact 5'/3' sticky overhang metadata for downstream cloning)
 */
class CloningOperations {
  static COMPLEMENT = Object.freeze({ A: 'T', T: 'A', G: 'C', C: 'G', N: 'N' });
  static CORE1 = 'TTTGTACAAAAAAGC';
  static CORE2 = 'TTTGTACAAGAAAGC';
  static ATT_B1 = 'ACAAGTTTGTACAAAAAAGCAGGCT';
  static ATT_B2 = 'ACCACTTTGTACAAGAAAGCTGGGT';
  static P2L_ARM = 80; // canonical attP2 left-arm length, verified against annotated donors

  // High-fidelity 4-bp Golden Gate overhang sets (Pryor et al., 2020 / NEB Potapov et al., 2018)
  static HIGH_FIDELITY_4BP_OVERHANGS = Object.freeze([
    'GGAG',
    'TACT',
    'AATG',
    'AGGT',
    'GCTT',
    'CGCT',
    'TGCC',
    'ACTA',
    'CCAT',
    'GAGA',
    'CAAA',
    'GTCA',
    'TTAC',
    'TAGG',
    'CCTC',
    'TCAA',
    'GTTG',
    'ACGA',
    'CTGA',
    'TGCG',
  ]);

  // Verified orthogonal 3-bp overhang set for 3-nt Type IIS enzymes (SapI / BspQI).
  // First 6 entries have pairwise Hamming distance >= 2 (including reverse complements).
  static HIGH_FIDELITY_3BP_OVERHANGS = Object.freeze([
    'AAC',
    'ACA',
    'AGG',
    'CAA',
    'CTC',
    'GGA',
    'ATG',
    'TCG',
    'GTC',
    'CTG',
    'TAC',
    'ACT',
  ]);

  /**
   * Derive exact Type IIS spacer and sticky-overhang geometry from cut offsets.
   */
  static resolveTypeIIsGeometry(enzymeOrName, database = null) {
    const db = database || CloningOperations.enzymeDatabase();
    const enzyme = typeof enzymeOrName === 'string' ? CloningOperations.resolveEnzyme(enzymeOrName, db) : enzymeOrName;
    if (!enzyme || enzyme.nicking) {
      throw new Error('Valid non-nicking Type IIS enzyme is required.');
    }
    const recLen = enzyme.recognition.length;
    const nearCut = Math.min(enzyme.topCut, enzyme.bottomCut);
    const farCut = Math.max(enzyme.topCut, enzyme.bottomCut);
    const spacerLen = Math.max(0, nearCut - recLen);
    const overhangLen = Math.abs(enzyme.bottomCut - enzyme.topCut);
    return {
      enzyme: enzyme.name,
      recognition: enzyme.recognition,
      recognitionLength: recLen,
      spacerLen,
      overhangLen,
      farCutOffset: farCut - recLen,
      is5PrimeOverhang: enzyme.topCut < enzyme.bottomCut,
    };
  }

  /**
   * Pick orthogonal high-fidelity Golden Gate overhangs matching an enzyme's
   * exact overhang length (3 bp for SapI/BspQI, 4 bp for BsaI/BsmBI/BbsI/PaqCI).
   * Starts from curated empirical sets (20 for 4-bp, 12 for 3-bp) and extends
   * deterministically with non-palindromic, reverse-complement-disjoint overhangs
   * when assembling larger part counts.
   */
  static getHighFidelityOverhangs(overhangLen = 4, count = 2) {
    const len = overhangLen === 3 ? 3 : 4;
    const rawPool = len === 3 ? CloningOperations.HIGH_FIDELITY_3BP_OVERHANGS : CloningOperations.HIGH_FIDELITY_4BP_OVERHANGS;
    const n = Math.max(1, Math.floor(Number(count) || 2));

    const selected = [];
    const used = new Set();
    for (const oh of rawPool) {
      const rc = CloningOperations.reverseComplement(oh);
      if (oh === rc || used.has(oh) || used.has(rc)) continue;
      selected.push(oh);
      used.add(oh);
      used.add(rc);
      if (selected.length === n) return selected;
    }

    const bases = ['A', 'C', 'G', 'T'];
    const allKmers = [];
    const build = prefix => {
      if (prefix.length === len) {
        allKmers.push(prefix);
        return;
      }
      for (const b of bases) build(prefix + b);
    };
    build('');

    const hamming = (a, b) => {
      let d = 0;
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) d++;
      return d;
    };

    const candidates = [];
    const seenCanon = new Set();
    for (const kmer of allKmers) {
      if (used.has(kmer)) continue;
      const rc = CloningOperations.reverseComplement(kmer);
      if (kmer === rc) continue; // skip palindromes
      const canon = kmer < rc ? kmer : rc;
      if (seenCanon.has(canon)) continue;
      seenCanon.add(canon);
      const gc = (kmer.match(/[GC]/g) || []).length;
      const isHomopolymer = /^([ACGT])\1+$/.test(kmer);
      candidates.push({ seq: kmer, rc, isHomopolymer, gcBias: Math.abs(gc - len / 2) });
    }

    while (selected.length < n && candidates.length > 0) {
      let bestIdx = -1;
      let bestMinDist = -1;
      let bestHomopolymer = true;
      let bestGcBias = Infinity;
      for (let i = 0; i < candidates.length; i++) {
        const c = candidates[i];
        let minDist = len;
        for (const u of used) {
          const d = hamming(c.seq, u);
          if (d < minDist) minDist = d;
          if (minDist === 0) break;
        }
        const better =
          bestIdx === -1 ||
          (c.isHomopolymer !== bestHomopolymer && !c.isHomopolymer) ||
          (c.isHomopolymer === bestHomopolymer &&
            (minDist > bestMinDist || (minDist === bestMinDist && c.gcBias < bestGcBias)));
        if (better) {
          bestIdx = i;
          bestMinDist = minDist;
          bestHomopolymer = c.isHomopolymer;
          bestGcBias = c.gcBias;
        }
      }
      if (bestIdx === -1) break;
      const chosen = candidates.splice(bestIdx, 1)[0];
      selected.push(chosen.seq);
      used.add(chosen.seq);
      used.add(chosen.rc);
    }

    if (selected.length < n) {
      throw new Error(
        `Cannot generate ${n} unique non-palindromic ${len}-bp Golden Gate overhangs (maximum is ${selected.length}).`
      );
    }
    return selected;
  }

  /**
   * Generate a neutral Type IIS spacer of exact length `spacerLen` avoiding
   * accidental recreation of the enzyme recognition site.
   */
  static generateTypeIIsSpacer(spacerLen = 1, recognition = '') {
    const len = Math.max(0, Math.floor(Number(spacerLen) || 0));
    if (len === 0) return '';
    const candidates = ['ACGTACGT', 'TGCATGCA', 'CATGCATG', 'GTACGTAC'];
    const rec = String(recognition || '').toUpperCase();
    const rcRec = rec ? CloningOperations.reverseComplement(rec) : '';
    for (const pool of candidates) {
      const sp = pool.slice(0, len);
      const joined = rec + sp;
      if (!rec || (joined.indexOf(rec, 1) === -1 && (!rcRec || !joined.includes(rcRec)))) {
        return sp;
      }
    }
    return 'A'.repeat(len);
  }

  static reverseComplement(sequence) {
    const map = CloningOperations.COMPLEMENT;
    return String(sequence || '')
      .toUpperCase()
      .split('')
      .reverse()
      .map(base => map[base] || base)
      .join('');
  }

  static cleanSequence(text, name) {
    if (typeof text !== 'string' || !text.trim()) throw new Error(`${name} is required.`);
    const cleaned = text
      .toUpperCase()
      .replace(/>[^\n]*\n?/g, ' ')
      .replace(/[\s\d/\\|:;,+*-]/g, '');
    if (!cleaned) throw new Error(`${name} is empty after removing whitespace and FASTA headers.`);
    if (/[^ACGTN]/.test(cleaned)) throw new Error(`${name} contains characters outside A/C/G/T/N.`);
    return cleaned;
  }

  static cleanPrimer(text, name) {
    if (typeof text !== 'string' || !text.trim()) throw new Error(`${name} primer is required.`);
    const cleaned = text.toUpperCase().replace(/[\s\d/\\|:;,+*-]/g, '');
    if (!cleaned) throw new Error(`${name} primer is empty.`);
    if (/[^ACGTN]/.test(cleaned)) throw new Error(`${name} primer contains characters outside A/C/G/T/N.`);
    if (cleaned.length < 12) throw new Error(`${name} primer must be at least 12 nt.`);
    return cleaned;
  }

  static enzymeDatabase() {
    if (typeof module !== 'undefined' && module.exports) {
      const Database = require('./chat/services/RestrictionEnzymeDatabase');
      return new Database();
    }
    return new window.RestrictionEnzymeDatabase();
  }

  static resolveEnzyme(name, database) {
    const enzyme = database.get(String(name || '').trim());
    if (!enzyme) throw new Error(`Unknown restriction enzyme "${name}". Use the enzyme catalog for valid names.`);
    if (enzyme.nicking) throw new Error(`${enzyme.name} only nicks one strand and cannot be simulated as a cut.`);
    return enzyme;
  }

  static findMotif(sequence, motif, database) {
    const hits = [];
    if (database && /[^ACGT]/.test(motif)) {
      const regex = database.getIUPACRegex(motif);
      let match;
      while ((match = regex.exec(sequence)) !== null) {
        hits.push({ index: match.index, site: match[0] });
        regex.lastIndex = match.index + 1;
      }
      return hits;
    }
    for (let index = sequence.indexOf(motif); index !== -1; index = sequence.indexOf(motif, index + 1)) {
      hits.push({ index, site: motif });
    }
    return hits;
  }

  /** Extract circular or linear slice cleanly across origin boundaries. */
  static _sliceSequence(sequence, start, end, circular = false) {
    const n = sequence.length;
    if (!n) return '';
    if (!circular) {
      return sequence.slice(Math.max(0, start), Math.min(n, end));
    }
    const len = end - start;
    if (len <= 0) return '';
    let out = '';
    let pos = ((start % n) + n) % n;
    let remaining = len;
    while (remaining > 0) {
      const take = Math.min(remaining, n - pos);
      out += sequence.slice(pos, pos + take);
      remaining -= take;
      pos = 0;
    }
    return out;
  }

  /**
   * Cut events on the top coordinate line: t = top-strand boundary, b = bottom-strand boundary.
   * For circular sequences, scans across the origin and normalizes cut coordinates modulo n.
   * Deduplicates overlapping/isoschizomer cuts at identical (t, b) positions.
   */
  static findCuts(sequence, enzymeNames, database, { topology = 'linear' } = {}) {
    const upper = String(sequence || '').toUpperCase();
    const n = upper.length;
    const circular = topology === 'circular';
    const rawEvents = [];

    for (const name of enzymeNames) {
      const enzyme = CloningOperations.resolveEnzyme(name, database);
      const { recognition, topCut, bottomCut } = enzyme;
      const len = recognition.length;
      const searchSpace = circular && n >= len ? upper + upper.slice(0, len - 1) : upper;

      const pushHit = (hitIndex, site, rawT, rawB, strand) => {
        if (hitIndex >= n) return;
        if (!circular) {
          if (rawT < 0 || rawB < 0 || rawT > n || rawB > n) return;
          rawEvents.push({
            t: rawT,
            b: rawB,
            siteIndex: hitIndex,
            strand,
            enzyme: enzyme.name,
            site,
            spansOrigin: false,
          });
        } else {
          const mod = v => ((v % n) + n) % n;
          const t = mod(rawT);
          const b = mod(rawB);
          // Preserve signed overhang offset (rawB - rawT) so wrap-around overhangs stay exact.
          rawEvents.push({
            t,
            b,
            overhangSigned: rawB - rawT,
            siteIndex: hitIndex,
            strand,
            enzyme: enzyme.name,
            site,
            spansOrigin: hitIndex + len > n,
          });
        }
      };

      for (const hit of CloningOperations.findMotif(searchSpace, recognition, database)) {
        pushHit(hit.index, hit.site, hit.index + topCut, hit.index + bottomCut, '+');
      }
      const reverse = database.reverseComplementIUPAC(recognition);
      if (reverse !== recognition) {
        for (const hit of CloningOperations.findMotif(searchSpace, reverse, database)) {
          pushHit(hit.index, hit.site, hit.index + len - bottomCut, hit.index + len - topCut, '-');
        }
      }
    }

    rawEvents.sort((a, b) => a.t - b.t || a.b - b.b);

    // Deduplicate identical cut coordinates (e.g. isoschizomers or repeated enzyme names)
    const events = [];
    for (const ev of rawEvents) {
      const prev = events[events.length - 1];
      if (prev && prev.t === ev.t && prev.b === ev.b) {
        if (!prev.enzymes) prev.enzymes = [prev.enzyme];
        if (!prev.enzymes.includes(ev.enzyme)) prev.enzymes.push(ev.enzyme);
      } else {
        events.push(ev);
      }
    }
    return events;
  }

  /**
   * End metadata for the fragment boundary at a cut. `side` selects which of the
   * two fragments meeting at the cut is described. `len` is the protruding
   * single-strand length; `seq` is that protrusion read 5'→3' on its own strand.
   */
  static endFromCut(top, cut, side, circular = false) {
    const { t, b } = cut;
    const diff = Number.isFinite(cut.overhangSigned) ? cut.overhangSigned : b - t;
    if (diff === 0) return { len: 0, strand: null, seq: '' };
    const absLen = Math.abs(diff);
    const bases =
      diff > 0
        ? CloningOperations._sliceSequence(top, t, t + absLen, circular)
        : CloningOperations._sliceSequence(top, t - absLen, t, circular);
    if (side === 'left') {
      return diff > 0
        ? { len: absLen, strand: 'top', seq: bases }
        : {
            len: absLen,
            strand: 'bottom',
            seq: CloningOperations.reverseComplement(bases),
          };
    }
    return diff > 0
      ? {
          len: absLen,
          strand: 'bottom',
          seq: CloningOperations.reverseComplement(bases),
        }
      : { len: absLen, strand: 'top', seq: bases };
  }

  /**
   * Carry 1-based inclusive annotations from a source sequence onto a fragment
   * defined by 0-based [start, end) on source (possibly wrapping origin).
   */
  static _mapFeaturesToFragment(sourceFeatures, sourceLength, fragStart, fragLen, circular = false, targetOffset = 0) {
    const mapped = [];
    let dropped = 0;
    for (const feature of sourceFeatures || []) {
      const fStart = Number(feature.start);
      const fEnd = Number(feature.end);
      if (!Number.isFinite(fStart) || !Number.isFinite(fEnd) || fEnd < fStart) continue;
      const featureLength = fEnd - fStart + 1;
      const delta = circular
        ? (((fStart - 1 - fragStart) % sourceLength) + sourceLength) % sourceLength
        : fStart - 1 - fragStart;
      if (delta >= 0 && delta + featureLength <= fragLen) {
        mapped.push({
          ...feature,
          start: targetOffset + delta + 1,
          end: targetOffset + delta + featureLength,
        });
      } else {
        dropped++;
      }
    }
    return { mapped, dropped };
  }

  /** Digest into fragments whose top strands cover every base exactly once. */
  static digest(sequence, enzymeNames, { topology = 'circular', database, features = [], allowNoCuts = false } = {}) {
    const db = database || CloningOperations.enzymeDatabase();
    const upper = String(sequence || '').toUpperCase();
    const n = upper.length;
    const circular = topology === 'circular';
    const events = CloningOperations.findCuts(upper, enzymeNames, db, { topology });

    if (events.length === 0) {
      if (!allowNoCuts) throw new Error(`No ${enzymeNames.join('/')} site found in this sequence.`);
      return {
        events: [],
        fragments: [
          {
            top: upper,
            start: 0,
            end: n,
            circularWrap: false,
            circular,
            leftEnd: { len: 0, strand: null, seq: '' },
            rightEnd: { len: 0, strand: null, seq: '' },
            cutEnzymes: circular ? ['uncut', 'uncut'] : ['record end', 'record end'],
            features: (features || []).map(f => ({ ...f })),
          },
        ],
      };
    }

    const boundaries = circular
      ? events
      : [{ t: 0, b: 0, terminal: true }, ...events, { t: n, b: n, terminal: true }];
    const pairs = circular ? boundaries.length : boundaries.length - 1;
    const fragments = [];
    for (let i = 0; i < pairs; i++) {
      const startCut = boundaries[i];
      const endCut = boundaries[(i + 1) % boundaries.length];
      const start = startCut.terminal ? 0 : startCut.t;
      const end = endCut.terminal ? n : endCut.t;
      const singleCircularCut = circular && pairs === 1;
      const circularWrap = singleCircularCut || (circular && end <= start);
      const fragLen = singleCircularCut ? n : circularWrap ? n - start + end : end - start;
      const top = singleCircularCut
        ? upper.slice(start) + upper.slice(0, start)
        : circularWrap
          ? upper.slice(start) + upper.slice(0, end)
          : upper.slice(start, end);
      const { mapped } = CloningOperations._mapFeaturesToFragment(features, n, start, fragLen, circular, 0);
      fragments.push({
        top,
        start,
        end: circularWrap ? start + fragLen : end,
        circularWrap,
        circular: false,
        leftEnd: startCut.terminal
          ? { len: 0, strand: null, seq: '' }
          : CloningOperations.endFromCut(upper, startCut, 'left', circular),
        rightEnd: endCut.terminal
          ? { len: 0, strand: null, seq: '' }
          : CloningOperations.endFromCut(upper, endCut, 'right', circular),
        cutEnzymes: [
          startCut.terminal ? 'record end' : startCut.enzymes ? startCut.enzymes.join('+') : startCut.enzyme,
          endCut.terminal ? 'record end' : endCut.enzymes ? endCut.enzymes.join('+') : endCut.enzyme,
        ],
        features: mapped,
      });
    }
    return { events, fragments };
  }

  /** Can the right end of the left fragment anneal to the left end of the right fragment? */
  static endsPair(leftEnd, rightStartEnd) {
    const a = leftEnd || { len: 0, strand: null, seq: '' };
    const b = rightStartEnd || { len: 0, strand: null, seq: '' };
    if (a.len === 0 && b.len === 0) return { compatible: true, kind: 'blunt', scar: false };
    if (a.len === 0 || b.len === 0) return { compatible: false };
    if (a.len !== b.len) return { compatible: false };
    if (a.strand === b.strand) return { compatible: false };
    const compatible = a.seq === CloningOperations.reverseComplement(b.seq);
    const scar = compatible && Boolean(a.enzyme && b.enzyme && a.enzyme !== b.enzyme);
    return { compatible, kind: 'sticky', scar };
  }

  static flipFragment(fragment) {
    const len = fragment.top.length;
    const flippedFeatures = (fragment.features || []).map(f => ({
      ...f,
      start: len - f.end + 1,
      end: len - f.start + 1,
      strand: f.strand === -1 || f.strand === '-' ? 1 : -1,
    }));
    const flipEnd = end => ({
      len: end.len,
      strand: end.len === 0 ? null : end.strand === 'top' ? 'bottom' : 'top',
      seq: end.len === 0 ? '' : CloningOperations.reverseComplement(end.seq),
    });
    return {
      ...fragment,
      top: CloningOperations.reverseComplement(fragment.top),
      leftEnd: flipEnd(fragment.rightEnd),
      rightEnd: flipEnd(fragment.leftEnd),
      cutEnzymes: fragment.cutEnzymes ? [fragment.cutEnzymes[1], fragment.cutEnzymes[0]] : undefined,
      features: flippedFeatures,
      reversed: !fragment.reversed,
    };
  }

  /** Parse multi-FASTA, one-sequence-per-line text, or structured part objects. */
  static parseFragments(input, minCount, name) {
    if (Array.isArray(input)) {
      const parsed = input.map((item, idx) => {
        if (typeof item === 'string') {
          const seq = CloningOperations.cleanSequence(item, `fragment ${idx + 1}`);
          return { name: `fragment ${idx + 1}`, seq, length: seq.length, topology: 'linear', features: [] };
        }
        const label = item?.name || `fragment ${idx + 1}`;
        const seq = CloningOperations.cleanSequence(item?.sequence || item?.seq || '', label);
        return {
          name: label,
          seq,
          length: seq.length,
          topology: item?.topology === 'circular' ? 'circular' : 'linear',
          features: Array.isArray(item?.features) ? item.features.map(f => ({ ...f })) : [],
        };
      });
      if (parsed.length < minCount) {
        throw new Error(`${name || 'Fragments'}: provide at least ${minCount} sequence(s).`);
      }
      return parsed;
    }

    if (typeof input !== 'string' || !input.trim()) {
      throw new Error(`${name || 'Fragments'}: paste at least ${minCount} sequence(s).`);
    }
    const blocks = [];
    let current = null;
    let headerJustOpened = false;
    for (const rawLine of input.split(/[\r\n]+/)) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;
      if (/^>/.test(trimmed)) {
        current = { name: trimmed.slice(1).trim() || `fragment ${blocks.length + 1}`, seq: '' };
        blocks.push(current);
        headerJustOpened = true;
      } else if (current && headerJustOpened) {
        current.seq += trimmed;
      } else {
        current = { name: `fragment ${blocks.length + 1}`, seq: trimmed };
        blocks.push(current);
        headerJustOpened = false;
      }
    }
    const parsed = blocks.map(block => {
      const seq = CloningOperations.cleanSequence(block.seq, block.name);
      return { name: block.name, seq, length: seq.length, topology: 'linear', features: [] };
    });
    if (parsed.length < minCount) throw new Error(`${name || 'Fragments'}: paste at least ${minCount} sequence(s).`);
    return parsed;
  }

  /** Largest unique terminal overlap >= minOverlap between a's suffix and b's prefix (either orientation). */
  static terminalOverlap(a, b, minOverlap, maxScanLimit = 300) {
    const maxScan = Math.min(maxScanLimit, a.length, b.length);
    const occursOnce = (needle, hay) => hay.split(needle).length === 2;
    for (let len = maxScan; len >= minOverlap; len--) {
      const suffix = a.slice(a.length - len);
      const prefix = b.slice(0, len);
      if (suffix === prefix && occursOnce(suffix, b) && occursOnce(prefix, a)) {
        return { length: len, reversed: false, sequence: suffix };
      }
      const suffixB = b.slice(b.length - len);
      const rcSuffixB = CloningOperations.reverseComplement(suffixB);
      if (suffix === rcSuffixB && occursOnce(suffixB, b) && occursOnce(suffix, a)) {
        return { length: len, reversed: true, sequence: suffix };
      }
    }
    return null;
  }

  /** Try to order unordered fragments into a valid chain (and closed loop if circular). */
  static _orderOverlapPieces(pieces, minOverlap, topology) {
    // First test the given order verbatim (preserves deterministic behavior when already ordered)
    const testOrder = ordered => {
      const oriented = [{ ...ordered[0], features: (ordered[0].features || []).map(f => ({ ...f })) }];
      const overlaps = [];
      for (let i = 0; i < ordered.length - 1; i++) {
        const ov = CloningOperations.terminalOverlap(oriented[i].seq, ordered[i + 1].seq, minOverlap);
        if (!ov) return null;
        const nextPiece = { ...ordered[i + 1], features: (ordered[i + 1].features || []).map(f => ({ ...f })) };
        if (ov.reversed) {
          const n = nextPiece.seq.length;
          nextPiece.seq = CloningOperations.reverseComplement(nextPiece.seq);
          nextPiece.name += ' (reverse complement)';
          nextPiece.features = nextPiece.features.map(f => ({
            ...f,
            start: n - f.end + 1,
            end: n - f.start + 1,
            strand: f.strand === -1 || f.strand === '-' ? 1 : -1,
          }));
        }
        oriented.push(nextPiece);
        overlaps.push(ov);
      }
      if (topology === 'circular') {
        const closing = CloningOperations.terminalOverlap(
          oriented[oriented.length - 1].seq,
          oriented[0].seq,
          minOverlap
        );
        if (!closing || closing.reversed) return null;
        overlaps.push(closing);
      }
      return { oriented, overlaps };
    };

    const direct = testOrder(pieces);
    if (direct) return direct;

    // Auto-order via precomputed overlap adjacency + bounded DFS starting from pieces[0]
    // (scales cleanly to arbitrary fragment counts when overlaps are unique).
    const n = pieces.length;
    const orientedSeq = (idx, rev) => (rev ? CloningOperations.reverseComplement(pieces[idx].seq) : pieces[idx].seq);
    const buildOrientedPiece = (idx, rev) => {
      const nextPiece = { ...pieces[idx], features: (pieces[idx].features || []).map(f => ({ ...f })) };
      if (rev) {
        const len = nextPiece.seq.length;
        nextPiece.seq = CloningOperations.reverseComplement(nextPiece.seq);
        nextPiece.name += ' (reverse complement)';
        nextPiece.features = nextPiece.features.map(f => ({
          ...f,
          start: len - f.end + 1,
          end: len - f.start + 1,
          strand: f.strand === -1 || f.strand === '-' ? 1 : -1,
        }));
      }
      return nextPiece;
    };

    const adjCache = new Map();
    const getNeighbors = (idx, rev) => {
      const key = `${idx}:${rev ? 1 : 0}`;
      if (adjCache.has(key)) return adjCache.get(key);
      const currSeq = orientedSeq(idx, rev);
      const edges = [];
      for (let i = 1; i < n; i++) {
        if (i === idx) continue;
        const ov = CloningOperations.terminalOverlap(currSeq, pieces[i].seq, minOverlap);
        if (ov) edges.push({ nextIdx: i, nextRev: Boolean(ov.reversed), ov });
      }
      adjCache.set(key, edges);
      return edges;
    };

    const used = new Array(n).fill(false);
    used[0] = true;
    const path = [buildOrientedPiece(0, false)];
    const statePath = [{ idx: 0, rev: false }];
    const overlaps = [];
    let visits = 0;
    const maxVisits = 50000;

    const dfs = () => {
      if (++visits > maxVisits) return false;
      if (path.length === n) {
        if (topology === 'circular') {
          const closing = CloningOperations.terminalOverlap(path[path.length - 1].seq, path[0].seq, minOverlap);
          if (!closing || closing.reversed) return false;
          overlaps.push(closing);
        }
        return true;
      }
      const curr = statePath[statePath.length - 1];
      for (const edge of getNeighbors(curr.idx, curr.rev)) {
        if (used[edge.nextIdx]) continue;
        used[edge.nextIdx] = true;
        path.push(buildOrientedPiece(edge.nextIdx, edge.nextRev));
        statePath.push({ idx: edge.nextIdx, rev: edge.nextRev });
        overlaps.push(edge.ov);
        if (dfs()) return true;
        path.pop();
        statePath.pop();
        overlaps.pop();
        used[edge.nextIdx] = false;
      }
      return false;
    };

    if (dfs()) {
      return { oriented: path, overlaps, reordered: true };
    }

    return null;
  }

  static overlapAssembly(fragmentsInput, { minOverlap = 20, topology = 'circular', method = 'gibson', ctx = null } = {}) {
    const pieces = CloningOperations.parseFragments(fragmentsInput, 2, 'Assembly fragments');
    const solved = CloningOperations._orderOverlapPieces(pieces, minOverlap, topology);
    if (!solved) {
      // Find the exact failing junction in input order for a helpful error message
      for (let i = 0; i < pieces.length - 1; i++) {
        const ov = CloningOperations.terminalOverlap(pieces[i].seq, pieces[i + 1].seq, minOverlap);
        if (!ov) {
          throw new Error(
            `No unique terminal overlap of at least ${minOverlap} bp joins "${pieces[i].name}" to "${pieces[i + 1].name}".`
          );
        }
      }
      throw new Error(
        `No unique overlap of at least ${minOverlap} bp closes "${pieces[pieces.length - 1].name}" back onto "${pieces[0].name}".`
      );
    }

    const { oriented, overlaps, reordered } = solved;
    const Designer = CloningOperations._getPrimerDesigner(ctx);
    const junctions = [];
    const junctionMetrics = [];
    const warnings = [];

    if (method === 'gibson' || method === 'nebuilder') {
      for (const piece of oriented) {
        if (piece.seq.length < 200) {
          warnings.push(
            `Fragment "${piece.name}" is ${piece.seq.length} bp (<200 bp); exonuclease chew-back may reduce ${method} efficiency.`
          );
        }
      }
    }

    const assembledChunks = [];
    const features = [];
    let cursor = 0;

    for (let i = 0; i < oriented.length; i++) {
      const piece = oriented[i];
      const trimLeft = i === 0 ? 0 : overlaps[i - 1].length;
      const trimRight = topology === 'circular' && i === oriented.length - 1 ? overlaps[overlaps.length - 1].length : 0;
      const chunk = piece.seq.slice(trimLeft, piece.seq.length - trimRight);
      const pieceOriginInProduct = cursor - trimLeft;

      for (const f of piece.features || []) {
        const start = pieceOriginInProduct + f.start;
        const end = pieceOriginInProduct + f.end;
        if (start >= 1) {
          features.push({ ...f, start, end });
        }
      }

      assembledChunks.push(chunk);
      cursor += chunk.length;

      if (i < oriented.length - 1) {
        const ov = overlaps[i];
        const metric = CloningOperations._scoreOverlapJunction(
          ov.sequence,
          piece.name,
          oriented[i + 1].name,
          false,
          Designer
        );
        junctionMetrics.push(metric);
        junctions.push(
          `${piece.name} → ${oriented[i + 1].name}: ${ov.length} bp` +
            (Number.isFinite(metric.tm) ? ` (Tm ${metric.tm}°C, GC ${metric.gcContent}%)` : '')
        );
        if (metric.warnings.length) warnings.push(...metric.warnings);
      }
    }

    if (topology === 'circular') {
      const closing = overlaps[overlaps.length - 1];
      const metric = CloningOperations._scoreOverlapJunction(
        closing.sequence,
        oriented[oriented.length - 1].name,
        oriented[0].name,
        true,
        Designer
      );
      junctionMetrics.push(metric);
      junctions.push(
        `${oriented[oriented.length - 1].name} → ${oriented[0].name}: ${closing.length} bp (closes the circle)` +
          (Number.isFinite(metric.tm) ? ` (Tm ${metric.tm}°C, GC ${metric.gcContent}%)` : '')
      );
      if (metric.warnings.length) warnings.push(...metric.warnings);
    }

    const sequence = assembledChunks.join('');
    // Clamp feature ends to assembled sequence length
    const clampedFeatures = features
      .filter(f => f.start <= sequence.length && f.end >= 1)
      .map(f => ({
        ...f,
        start: Math.max(1, f.start),
        end: Math.min(sequence.length, f.end),
      }));

    const gc = (((sequence.match(/[GC]/g) || []).length / Math.max(1, sequence.length)) * 100).toFixed(1);
    return {
      sequence,
      topology,
      name: 'assembly',
      features: clampedFeatures,
      junctions: junctionMetrics,
      reordered: Boolean(reordered),
      warnings,
      summary: [
        `${oriented.length} fragments joined${reordered ? ' (auto-ordered)' : ''}; overlaps ${overlaps.map(o => `${o.length} bp`).join(', ')}`,
        `${sequence.length.toLocaleString()} bp · ${topology} · GC ${gc}%`,
      ],
      detail: junctions,
    };
  }

  static _scoreOverlapJunction(seq, fromName, toName, closesCircle, Designer) {
    const gcContent = Number((((seq.match(/[GC]/g) || []).length / Math.max(1, seq.length)) * 100).toFixed(1));
    let tm = null;
    let hairpin = null;
    const warnings = [];
    if (Designer) {
      if (typeof Designer.calculateTm === 'function') {
        tm = Number(Designer.calculateTm(seq).toFixed(1));
      }
      if (typeof Designer.calculateHairpin === 'function' && seq.length <= 200) {
        hairpin = Designer.calculateHairpin(seq);
      }
    }
    if (tm !== null && tm < 48) {
      warnings.push(`Overlap ${fromName} → ${toName} has low Tm (${tm}°C < 48°C); consider extending the homology arm.`);
    } else if (tm !== null && tm > 72) {
      warnings.push(`Overlap ${fromName} → ${toName} has high Tm (${tm}°C > 72°C); risk of mispriming/secondary structure.`);
    }
    if (hairpin?.flagged) {
      warnings.push(
        `Overlap ${fromName} → ${toName} has strong hairpin potential (ΔG = ${hairpin.deltaG} kcal/mol); may inhibit exonuclease assembly.`
      );
    }
    return {
      from: fromName,
      to: toName,
      length: seq.length,
      sequence: seq,
      gcContent,
      tm,
      hairpin,
      closesCircle,
      warnings,
    };
  }

  /**
   * Golden Gate / Type IIS multi-fragment scarless assembly simulation.
   * Digests all parts with a Type IIS enzyme (e.g. BsaI, BsmBI, BbsI, SapI, PaqCI),
   * checks internal cut sites & overhang fidelity (palindromes, duplicates, mismatches),
   * and assembles parts in topological order into a closed circle or linear product.
   */
  static goldenGate(inputs, ctx = {}) {
    const db = CloningOperations.enzymeDatabase();
    const enzymeName = String(inputs.enzyme || 'BsaI').trim();
    const enzyme = CloningOperations.resolveEnzyme(enzymeName, db);
    if (!enzyme.cutsOutsideSite && enzyme.isotype !== 'typeIIs') {
      throw new Error(`${enzyme.name} is not a Type IIS enzyme that cuts outside its recognition site.`);
    }

    const topology = inputs.topology === 'linear' ? 'linear' : 'circular';
    const rawParts = inputs.parts || inputs.fragments;
    const parts = CloningOperations.parseFragments(rawParts, 2, 'Golden Gate parts');

    const extractedParts = [];
    const internalSiteWarnings = [];
    const warnings = [];

    for (const part of parts) {
      const digest = CloningOperations.digest(part.seq, [enzyme.name], {
        topology: part.topology || 'linear',
        database: db,
        features: part.features || [],
        allowNoCuts: true,
      });

      if (digest.events.length === 0) {
        throw new Error(`Part "${part.name}" has no ${enzyme.name} (${enzyme.recognition}) recognition sites.`);
      }

      // Select the excised insert/backbone fragment whose ends are both cut by the Type IIS enzyme
      // and does not contain internal recognition sites.
      const candidateFrags = digest.fragments.filter(
        frag =>
          frag.leftEnd.len > 0 &&
          frag.rightEnd.len > 0 &&
          frag.cutEnzymes[0] === enzyme.name &&
          frag.cutEnzymes[1] === enzyme.name
      );

      if (candidateFrags.length === 0) {
        throw new Error(
          `Part "${part.name}" produced ${digest.events.length} ${enzyme.name} cut(s) and yielded no fragment flanked by two ${enzyme.name} sticky ends.`
        );
      }

      // Detect internal unwanted Type IIS sites: for linear parts, >2 cuts means internal site;
      // for circular acceptor vectors, >2 cuts means internal site.
      if (digest.events.length > 2) {
        internalSiteWarnings.push({
          part: part.name,
          cutCount: digest.events.length,
          enzyme: enzyme.name,
        });
        warnings.push(
          `Part "${part.name}" has ${digest.events.length} ${enzyme.name} sites (expected 2); internal site requires domestication.`
        );
      }

      // Pick the non-stuffer fragment: for circular backbone pick fragment with origin/marker or largest;
      // for linear PCR amplicon pick the excised internal fragment without enzyme recognition sites.
      const withoutRecSite = candidateFrags.filter(
        f => CloningOperations.findCuts(f.top, [enzyme.name], db, { topology: 'linear' }).length === 0
      );
      const pool = withoutRecSite.length ? withoutRecSite : candidateFrags;
      const chosen =
        part.topology === 'circular'
          ? CloningOperations._selectBackboneFragment(pool, 'marker')
          : pool.slice().sort((a, b) => b.top.length - a.top.length)[0];

      extractedParts.push({
        name: part.name,
        fragment: chosen,
        sourceTopology: part.topology,
      });
    }

    // Topological graph assembly by sticky-end matching (with automatic flipping and sticky-end indexing)
    const n = extractedParts.length;
    const endKey = end => (end?.len ? `${end.strand}:${end.seq}` : 'blunt');
    const neededKeyFor = prevEnd => {
      if (!prevEnd?.len) return 'blunt';
      const oppStrand = prevEnd.strand === 'top' ? 'bottom' : 'top';
      return `${oppStrand}:${CloningOperations.reverseComplement(prevEnd.seq)}`;
    };
    const byLeftEnd = new Map();
    const pushIndex = (key, entry) => {
      if (!byLeftEnd.has(key)) byLeftEnd.set(key, []);
      byLeftEnd.get(key).push(entry);
    };
    for (let i = 1; i < n; i++) {
      const cand = extractedParts[i];
      pushIndex(endKey(cand.fragment.leftEnd), { idx: i, name: cand.name, fragment: cand.fragment });
      const flipped = CloningOperations.flipFragment(cand.fragment);
      pushIndex(endKey(flipped.leftEnd), {
        idx: i,
        name: `${cand.name} (reverse complement)`,
        fragment: flipped,
      });
    }

    const used = new Array(n).fill(false);
    used[0] = true;
    const chain = [{ name: extractedParts[0].name, fragment: extractedParts[0].fragment }];
    let ggVisits = 0;
    const maxGgVisits = 50000;

    const dfs = () => {
      if (++ggVisits > maxGgVisits) return false;
      if (chain.length === n) {
        if (topology === 'circular') {
          return CloningOperations.endsPair(chain[n - 1].fragment.rightEnd, chain[0].fragment.leftEnd).compatible;
        }
        return true;
      }
      const prevEnd = chain[chain.length - 1].fragment.rightEnd;
      const matches = byLeftEnd.get(neededKeyFor(prevEnd)) || [];
      for (const m of matches) {
        if (used[m.idx]) continue;
        if (!CloningOperations.endsPair(prevEnd, m.fragment.leftEnd).compatible) continue;
        used[m.idx] = true;
        chain.push({ name: m.name, fragment: m.fragment });
        if (dfs()) return true;
        chain.pop();
        used[m.idx] = false;
      }
      return false;
    };

    if (!dfs()) {
      const endSummary = extractedParts
        .map(p => `${p.name} [${p.fragment.leftEnd.seq} .. ${p.fragment.rightEnd.seq}]`)
        .join('; ');
      throw new Error(
        `Golden Gate (${enzyme.name}) overhangs cannot assemble into a valid ${topology} construct. Fragment ends: ${endSummary}`
      );
    }

    // Analyze junction overhangs for palindromes, duplicates, and ligation fidelity
    const overhangs = [];
    const overhangCounts = new Map();
    const palindromicOverhangs = [];
    const duplicateOverhangs = [];
    const junctions = [];

    const pairCount = topology === 'circular' ? n : n - 1;
    for (let i = 0; i < pairCount; i++) {
      const leftPart = chain[i];
      const rightPart = chain[(i + 1) % n];
      const oh = rightPart.fragment.leftEnd.seq;
      const rcOh = CloningOperations.reverseComplement(oh);
      const canonical = oh < rcOh ? oh : rcOh;
      overhangs.push(oh);
      overhangCounts.set(canonical, (overhangCounts.get(canonical) || 0) + 1);
      const isPalindrome = oh === rcOh;
      if (isPalindrome) {
        palindromicOverhangs.push(oh);
        warnings.push(`Palindromic overhang "${oh}" at ${leftPart.name} → ${rightPart.name} can self-ligate.`);
      }
      junctions.push({
        from: leftPart.name,
        to: rightPart.name,
        overhang: oh,
        isPalindrome,
      });
    }

    for (const [canon, count] of overhangCounts.entries()) {
      if (count > 1) {
        duplicateOverhangs.push(canon);
        warnings.push(`Duplicate overhang "${canon}" appears ${count} times; assembly order is ambiguous.`);
      }
    }

    // Estimate ligation fidelity (penalizes palindromes, duplicates, 1-bp near-matches, AT-only overhangs)
    let fidelity = 1.0;
    if (palindromicOverhangs.length > 0) fidelity *= Math.pow(0.55, palindromicOverhangs.length);
    if (duplicateOverhangs.length > 0) fidelity *= Math.pow(0.4, duplicateOverhangs.length);
    const uniqueCanon = [...overhangCounts.keys()];
    let nearMatchPairs = 0;
    for (let i = 0; i < uniqueCanon.length; i++) {
      for (let j = i + 1; j < uniqueCanon.length; j++) {
        const a = uniqueCanon[i];
        const b = uniqueCanon[j];
        const rcB = CloningOperations.reverseComplement(b);
        const hamming = (x, y) => {
          let d = 0;
          for (let k = 0; k < Math.min(x.length, y.length); k++) if (x[k] !== y[k]) d++;
          return d;
        };
        if (Math.min(hamming(a, b), hamming(a, rcB)) <= 1) {
          nearMatchPairs++;
          warnings.push(`Overhangs "${a}" and "${b}" differ by <=1 bp; risk of mismatch ligation.`);
        }
      }
    }
    if (nearMatchPairs > 0) fidelity *= Math.pow(0.88, nearMatchPairs);
    const fidelityScore = Number((fidelity * 100).toFixed(1));

    // Concatenate sequence and remap all features
    let offset = 0;
    const features = [];
    const seqParts = [];
    for (const item of chain) {
      for (const f of item.fragment.features || []) {
        features.push({ ...f, start: offset + f.start, end: offset + f.end });
      }
      seqParts.push(item.fragment.top);
      offset += item.fragment.top.length;
    }
    const sequence = seqParts.join('');

    // Verify no residual Type IIS recognition sites in final product
    const residualCuts = CloningOperations.findCuts(sequence, [enzyme.name], db, { topology });
    if (residualCuts.length > 0) {
      warnings.push(
        `Assembled construct still contains ${residualCuts.length} residual ${enzyme.name} recognition site(s); product will be re-cut during Golden Gate cycling.`
      );
    }

    const gc = (((sequence.match(/[GC]/g) || []).length / Math.max(1, sequence.length)) * 100).toFixed(1);
    return {
      sequence,
      topology,
      name: `golden-gate-${enzyme.name.toLowerCase()}`,
      features,
      enzyme: enzyme.name,
      overhangs,
      junctions,
      palindromicOverhangs,
      duplicateOverhangs,
      nearMatchPairs,
      internalSites: internalSiteWarnings,
      residualSiteCount: residualCuts.length,
      fidelityScore,
      warnings,
      summary: [
        `Golden Gate (${enzyme.name}): ${n} parts assembled → ${sequence.length.toLocaleString()} bp ${topology} (GC ${gc}%)`,
        `Overhangs: ${overhangs.join(' · ')} · Predicted fidelity ${fidelityScore}%`,
        `${features.length} annotation(s) preserved · ${residualCuts.length} residual ${enzyme.name} site(s)`,
      ],
      detail: junctions.map(j => `${j.from} → ${j.to}: 4-bp overhang ${j.overhang}${j.isPalindrome ? ' (palindrome!)' : ''}`),
    };
  }

  static _getPrimerDesigner(ctx = null) {
    if (ctx?.primerDesigner) return ctx.primerDesigner;
    const fromService = ctx?.browser?.primerBindingService?._getDesigner?.();
    if (fromService) return fromService;
    if (typeof window !== 'undefined' && window.PrimerDesigner) return window.PrimerDesigner;
    if (typeof require === 'function') {
      try {
        return require('./PrimerDesigner');
      } catch {
        return null;
      }
    }
    return null;
  }

  static _getBindingStringency(ctx = null) {
    const defaults = {
      maxMismatches: 3,
      max3PrimeMismatches: 1,
      minBindingTm: undefined,
      scoringMode: 'fast',
      naConcentration: 0.05,
      mgConcentration: 0.0015,
      dntpConcentration: 0.0006,
      primerConcentration: 250e-9,
    };
    const configured =
      ctx?.bindingStringency ||
      ctx?.browser?.primerBindingService?.getStringency?.() ||
      (typeof window !== 'undefined' ? window.primerBindingService?.getStringency?.() : null);
    return configured ? { ...defaults, ...configured } : defaults;
  }

  static _resolveLibraryPrimerTail(primer, ctx = null) {
    const manager =
      ctx?.browser?.primerManager || (typeof window !== 'undefined' ? window.genomeBrowser?.primerManager : null);
    if (typeof manager?.listPrimers !== 'function') return '';
    const clean = value =>
      String(value || '')
        .toUpperCase()
        .replace(/[^ACGTN]/g, '');
    for (const item of manager.listPrimers()) {
      if (!item?.fivePrimeTail) continue;
      if (clean(item.sequence) !== primer) continue;
      const tail = clean(item.fivePrimeTail);
      if (tail && primer.startsWith(tail) && tail.length < primer.length) return tail;
    }
    return '';
  }

  /** 3'-anchored exact matcher for unannotated 5' cloning overhangs. */
  static _findAnchoredPrimerSites(primer, template, { circular = false, minAnneal = 8, anchorLength = 11 } = {}) {
    const anchorLen = Math.min(anchorLength, primer.length);
    const anchor = primer.slice(primer.length - anchorLen);
    const rcTemplate = CloningOperations.reverseComplement(template);
    const spaces = [
      { space: circular ? template + template : template, strand: 'top' },
      { space: circular ? rcTemplate + rcTemplate : rcTemplate, strand: 'bottom' },
    ];
    const seen = new Set();
    const hits = [];
    for (const { space, strand } of spaces) {
      let index = space.indexOf(anchor);
      while (index !== -1) {
        const anchorEnd = index + anchorLen;
        let anneal = anchorLen;
        while (
          anneal < primer.length &&
          anchorEnd - anneal - 1 >= 0 &&
          primer[primer.length - anneal - 1] === space[anchorEnd - anneal - 1]
        ) {
          anneal++;
        }
        const windowStart = anchorEnd - anneal;
        const windowEnd = windowStart + anneal;
        if (anneal >= minAnneal && windowStart >= 0 && windowEnd <= template.length * (circular ? 2 : 1)) {
          const topStart =
            strand === 'top'
              ? windowStart % template.length
              : (((template.length - windowEnd) % template.length) + template.length) % template.length;
          const key = `${strand}:${topStart}`;
          if (!seen.has(key)) {
            seen.add(key);
            hits.push({
              strand,
              start: topStart,
              anneal,
              tail: primer.slice(0, primer.length - anneal),
              mismatches: 0,
              bindingScore: 100,
              mismatchIndices: [],
            });
          }
        }
        index = space.indexOf(anchor, index + 1);
      }
    }
    return hits;
  }

  /**
   * Primer binding sites via the system's PrimerDesigner.findBindingSites
   * (using PrimerBindingService stringency), plus 3'-anchored matching for
   * unannotated 5' tails. Coordinates are 0-based on the template top strand.
   */
  static findPrimerSites(
    primer,
    template,
    { circular = false, minAnneal = 8, anchorLength = 11, fivePrimeTail = '', ctx = null } = {}
  ) {
    if (primer.length > template.length) throw new Error('The primer is longer than the template.');
    const Designer = CloningOperations._getPrimerDesigner(ctx);
    const stringency = CloningOperations._getBindingStringency(ctx);
    const explicitTail =
      typeof fivePrimeTail === 'string' && fivePrimeTail
        ? fivePrimeTail.toUpperCase().replace(/[^ACGTN]/g, '')
        : CloningOperations._resolveLibraryPrimerTail(primer, ctx);
    const tail =
      explicitTail && primer.startsWith(explicitTail) && explicitTail.length < primer.length ? explicitTail : '';
    const annealSeq = tail ? primer.slice(tail.length) : primer;

    const anchorKey = hit => {
      const threePrime = hit.strand === 'top' ? (hit.start + hit.anneal) % template.length : hit.start;
      return `${hit.strand}:${threePrime}`;
    };

    const byAnchor = new Map();

    if (
      Designer &&
      typeof Designer.findBindingSites === 'function' &&
      annealSeq.length > 0 &&
      !/[^ACGT]/.test(annealSeq)
    ) {
      const upperTemplate = template.toUpperCase();
      const searchTemplate = circular
        ? upperTemplate + upperTemplate.slice(0, Math.min(upperTemplate.length, annealSeq.length - 1))
        : upperTemplate;
      const predicted = Designer.findBindingSites(annealSeq, searchTemplate, stringency.maxMismatches, {
        max3PrimeMismatches: stringency.max3PrimeMismatches,
        minBindingTm: stringency.minBindingTm,
        scoringMode: stringency.scoringMode,
        naConcentration: stringency.naConcentration,
        mgConcentration: stringency.mgConcentration,
        dntpConcentration: stringency.dntpConcentration,
        primerConcentration: stringency.primerConcentration,
      });
      for (const site of predicted) {
        if (site.start >= template.length) continue;
        const strand = site.strand === '-' ? 'bottom' : 'top';
        const genomic = site.genomicSequence || site.sequence || '';
        const oriented = site.strand === '-' ? CloningOperations.reverseComplement(genomic) : genomic;
        const mismatchIndices = [];
        for (let i = 0; i < Math.min(annealSeq.length, oriented.length); i++) {
          if (annealSeq[i] !== oriented[i]) mismatchIndices.push(i);
        }
        const hit = {
          strand,
          start: site.start,
          anneal: annealSeq.length,
          tail,
          mismatches: Number.isFinite(site.mismatches) ? site.mismatches : mismatchIndices.length,
          bindingScore: Number.isFinite(site.bindingScore) ? site.bindingScore : 100,
          tm: site.bindingTm,
          deltaG: site.bindingDeltaG,
          mismatchIndices,
        };
        const key = anchorKey(hit);
        const existing = byAnchor.get(key);
        if (!existing || hit.bindingScore > existing.bindingScore) {
          byAnchor.set(key, hit);
        }
      }
    }

    if (!tail) {
      const anchored = CloningOperations._findAnchoredPrimerSites(primer, template, {
        circular,
        minAnneal,
        anchorLength,
      });
      for (const hit of anchored) {
        const key = anchorKey(hit);
        const existing = byAnchor.get(key);
        if (!existing) {
          byAnchor.set(key, hit);
        } else if (
          hit.tail.length >= 2 &&
          existing.mismatches >= 2 &&
          existing.mismatchIndices.length > 0 &&
          existing.mismatchIndices.every(idx => idx < hit.tail.length)
        ) {
          byAnchor.set(key, hit);
        }
      }
    }

    return Array.from(byAnchor.values()).sort(
      (a, b) =>
        (b.bindingScore ?? 0) - (a.bindingScore ?? 0) ||
        (a.mismatches ?? 0) - (b.mismatches ?? 0) ||
        b.anneal - a.anneal ||
        a.start - b.start
    );
  }

  /**
   * In-silico PCR simulator.
   * Enforces convergent strand orientation (top forward + bottom reverse), enumerates
   * ALL competing amplicons (off-target & single-primer self-priming) within maxAmpliconLength,
   * computes primer-pair thermodynamic QC, and carries annotations accurately across linear
   * and circular origin-wrapping amplicons.
   */
  static pcr(inputs, ctx) {
    const forward = CloningOperations.cleanPrimer(inputs.forward, 'Forward');
    const reverse = CloningOperations.cleanPrimer(inputs.reverse, 'Reverse');
    const circular = ctx.topology === 'circular';
    const template = String(ctx.sequence || '').toUpperCase();
    const maxAmpliconLength = Number.isFinite(Number(inputs.maxAmpliconLength))
      ? Number(inputs.maxAmpliconLength)
      : Math.max(20000, Math.min(template.length, 50000));

    const fHits = CloningOperations.findPrimerSites(forward, template, {
      circular,
      fivePrimeTail: inputs.forwardTail || '',
      ctx,
    });
    const rHits = CloningOperations.findPrimerSites(reverse, template, {
      circular,
      fivePrimeTail: inputs.reverseTail || '',
      ctx,
    });
    if (!fHits.length || !rHits.length) {
      const missing =
        !fHits.length && !rHits.length ? 'either primer' : !fHits.length ? 'the forward primer' : 'the reverse primer';
      throw new Error(`No binding site was found on this record for ${missing} under the current binding stringency.`);
    }

    const buildConvergentPairs = (topHits, bottomHits, fwdSeq, revSeq, pairLabel) => {
      const pairs = [];
      for (const fSite of topHits) {
        for (const rSite of bottomHits) {
          const wrapsOrigin = circular && rSite.start < fSite.start;
          if (!circular && rSite.start <= fSite.start) continue;
          const bodyLen = wrapsOrigin
            ? template.length - fSite.start + rSite.start + rSite.anneal
            : rSite.start + rSite.anneal - fSite.start;
          if (bodyLen <= 0 || bodyLen > maxAmpliconLength) continue;
          const ampliconLen = bodyLen + fSite.tail.length + rSite.tail.length;
          pairs.push({
            f: fSite,
            r: rSite,
            fwdSeq,
            revSeq,
            pairLabel,
            wrapsOrigin,
            bodyLen,
            ampliconLen,
            score: (fSite.bindingScore ?? 0) + (rSite.bindingScore ?? 0),
            mismatches: (fSite.mismatches ?? 0) + (rSite.mismatches ?? 0),
          });
        }
      }
      return pairs.sort((a, b) => b.score - a.score || a.mismatches - b.mismatches || a.ampliconLen - b.ampliconLen);
    };

    // Valid convergent orientations: (F on top, R on bottom) OR (R on top, F on bottom)
    const frPairs = buildConvergentPairs(
      fHits.filter(s => s.strand === 'top'),
      rHits.filter(s => s.strand === 'bottom'),
      forward,
      reverse,
      'F+R'
    );
    const rfPairs = buildConvergentPairs(
      rHits.filter(s => s.strand === 'top'),
      fHits.filter(s => s.strand === 'bottom'),
      reverse,
      forward,
      'R+F'
    );
    const candidates = [...frPairs, ...rfPairs].sort(
      (a, b) => b.score - a.score || a.mismatches - b.mismatches || a.ampliconLen - b.ampliconLen
    );

    if (!candidates.length) {
      throw new Error(
        `No convergent primer pair produces an amplicon within ${maxAmpliconLength.toLocaleString()} bp (the reverse primer must bind the opposite strand downstream of the forward primer).`
      );
    }

    // Also detect single-primer self-priming amplicons (F+F and R+R)
    const selfPrimingFF = buildConvergentPairs(
      fHits.filter(s => s.strand === 'top'),
      fHits.filter(s => s.strand === 'bottom'),
      forward,
      forward,
      'F+F'
    );
    const selfPrimingRR = buildConvergentPairs(
      rHits.filter(s => s.strand === 'top'),
      rHits.filter(s => s.strand === 'bottom'),
      reverse,
      reverse,
      'R+R'
    );
    const selfPrimingAmplicons = [...selfPrimingFF, ...selfPrimingRR].slice(0, 10).map(item => ({
      pairLabel: item.pairLabel,
      start: item.f.start + 1,
      end: ((item.r.start + item.r.anneal - 1) % template.length) + 1,
      length: item.ampliconLen,
      score: item.score,
      mismatches: item.mismatches,
    }));

    const materialize = item => {
      const { f, r, fwdSeq, revSeq, wrapsOrigin, bodyLen } = item;
      const bodyEnd = f.start + bodyLen;
      const body = CloningOperations._sliceSequence(template, f.start, bodyEnd, circular);
      const rawSequence =
        body.length >= f.anneal + r.anneal
          ? fwdSeq + body.slice(f.anneal, body.length - r.anneal) + CloningOperations.reverseComplement(revSeq)
          : f.tail + body + CloningOperations.reverseComplement(r.tail);
      const { mapped: rawFeatures } = CloningOperations._mapFeaturesToFragment(
        ctx.features || [],
        template.length,
        f.start,
        bodyLen,
        circular,
        f.tail.length
      );
      // Orient every PCR amplicon canonically 5'-[forward primer] -> ... -> [RC(reverse primer)]-3'.
      // When the forward primer binds the bottom/minus strand (pairLabel === 'R+F'), reverse-complement
      // the slice and invert feature coordinates so minus-strand genes amplify in sense orientation.
      const orientForward = item.pairLabel === 'R+F';
      const sequence = orientForward ? CloningOperations.reverseComplement(rawSequence) : rawSequence;
      const seqLen = sequence.length;
      const features = orientForward
        ? rawFeatures.map(feat => ({
            ...feat,
            start: seqLen - feat.end + 1,
            end: seqLen - feat.start + 1,
            strand: -(feat.strand || 1),
          }))
        : rawFeatures;
      const wrappedEnd = bodyEnd > template.length ? bodyEnd - template.length : bodyEnd;
      const location =
        circular && (wrapsOrigin || bodyEnd > template.length)
          ? `${f.start + 1}..${template.length},1..${wrappedEnd}`
          : `${f.start + 1}..${bodyEnd}`;
      return {
        sequence,
        features,
        location,
        start: f.start + 1,
        end: wrappedEnd,
        length: sequence.length,
        wrapsOrigin: Boolean(wrapsOrigin || bodyEnd > template.length),
        f,
        r,
        pairLabel: item.pairLabel,
        score: item.score,
        mismatches: item.mismatches,
      };
    };

    const primary = materialize(candidates[0]);
    const offTargetAmplicons = candidates.slice(1, 20).map(item => ({
      pairLabel: item.pairLabel,
      start: item.f.start + 1,
      end: ((item.r.start + item.r.anneal - 1) % template.length) + 1,
      length: item.ampliconLen,
      score: item.score,
      mismatches: item.mismatches,
    }));

    // Thermodynamic QC for PCR primers
    const Designer = CloningOperations._getPrimerDesigner(ctx);
    let thermodynamics = null;
    const warnings = [];
    if (Designer) {
      // When pairLabel === 'R+F' (minus-strand target), primary.f is the top-strand
      // hit of `reverse` and primary.r is the bottom-strand hit of `forward`.
      // Always strip each primer's OWN 5' tail before calculating annealing Tm.
      const isRF = primary.pairLabel === 'R+F';
      const fwdHit = isRF ? primary.r : primary.f;
      const revHit = isRF ? primary.f : primary.r;
      const fAnneal = fwdHit.tail ? forward.slice(fwdHit.tail.length) : forward;
      const rAnneal = revHit.tail ? reverse.slice(revHit.tail.length) : reverse;
      const rawConds = ctx?.tmConditions || ctx?.bindingStringency || null;
      const thermoOptions = {};
      if (rawConds && typeof rawConds === 'object') {
        for (const key of ['naConcentration', 'mgConcentration', 'dntpConcentration', 'primerConcentration']) {
          if (Number.isFinite(Number(rawConds[key]))) thermoOptions[key] = Number(rawConds[key]);
        }
      }
      const hasThermoOptions = Object.keys(thermoOptions).length > 0;
      const fTm =
        typeof Designer.calculateTm === 'function'
          ? Number(Designer.calculateTm(fAnneal, hasThermoOptions ? thermoOptions : undefined).toFixed(2))
          : null;
      const rTm =
        typeof Designer.calculateTm === 'function'
          ? Number(Designer.calculateTm(rAnneal, hasThermoOptions ? thermoOptions : undefined).toFixed(2))
          : null;
      const tmDifference = fTm !== null && rTm !== null ? Number(Math.abs(fTm - rTm).toFixed(2)) : null;
      const recommendedTa = fTm !== null && rTm !== null ? Number((Math.min(fTm, rTm) - 3).toFixed(1)) : null;
      const forwardHairpin =
        typeof Designer.calculateHairpin === 'function'
          ? Designer.calculateHairpin(forward, hasThermoOptions ? thermoOptions : undefined)
          : null;
      const reverseHairpin =
        typeof Designer.calculateHairpin === 'function'
          ? Designer.calculateHairpin(reverse, hasThermoOptions ? thermoOptions : undefined)
          : null;
      const heteroDimer =
        typeof Designer.calculateDimer === 'function'
          ? Designer.calculateDimer(forward, reverse, hasThermoOptions ? thermoOptions : undefined)
          : null;
      thermodynamics = {
        forwardAnnealTm: fTm,
        reverseAnnealTm: rTm,
        tmDifference,
        recommendedTa,
        forwardHairpin,
        reverseHairpin,
        heteroDimer,
      };
      if (tmDifference !== null && tmDifference > 3) {
        warnings.push(`Primer annealing Tm difference is ${tmDifference}°C (> 3°C).`);
      }
      if (heteroDimer?.flagged) {
        warnings.push(
          `Primer pair forms a stable hetero-dimer (ΔG = ${heteroDimer.deltaG} kcal/mol${heteroDimer.involves3Prime ? ', involving 3′ end' : ''}).`
        );
      }
    }
    if (offTargetAmplicons.length > 0) {
      warnings.push(
        `Detected ${offTargetAmplicons.length} off-target competing amplicon(s): ${offTargetAmplicons.map(a => `${a.length} bp`).join(', ')}.`
      );
    }
    if (selfPrimingAmplicons.length > 0) {
      warnings.push(
        `Detected ${selfPrimingAmplicons.length} single-primer self-priming amplicon(s) (${selfPrimingAmplicons.map(a => `${a.pairLabel}:${a.length} bp`).join(', ')}).`
      );
    }

    const describe = (site, label) => {
      const parts = [`anneal ${site.anneal} nt`];
      if (site.mismatches > 0) parts.push(`${site.mismatches} mismatch${site.mismatches === 1 ? '' : 'es'}`);
      if (site.tail) parts.push(`5′ tail ${site.tail.length} nt`);
      return `${label} binds the ${site.strand} strand at ${site.start + 1} (${parts.join(', ')})`;
    };

    return {
      sequence: primary.sequence,
      topology: 'linear',
      name: 'pcr-product',
      features: primary.features,
      location: primary.location,
      ampliconCount: candidates.length,
      offTargetAmplicons,
      selfPrimingAmplicons,
      thermodynamics,
      warnings,
      summary: [
        `Amplicon ${primary.sequence.length.toLocaleString()} bp from ${ctx.chromosome || 'record'} ${primary.location}`,
        describe(primary.f, primary.pairLabel === 'R+F' ? 'Reverse' : 'Forward'),
        describe(primary.r, primary.pairLabel === 'R+F' ? 'Forward' : 'Reverse'),
        `${primary.features.length} annotation(s) carried into the product` +
          (offTargetAmplicons.length ? ` · ${offTargetAmplicons.length} off-target amplicon(s)` : ''),
      ],
      detail: offTargetAmplicons.map(a => `Off-target (${a.pairLabel}): ${a.start}..${a.end} (${a.length} bp, ${a.mismatches} mm)`),
    };
  }

  static mutagenesis(inputs, ctx) {
    if (inputs.mode === 'primers') return CloningOperations.mutagenesisPrimers(inputs, ctx);
    const sequence = String(ctx.sequence || '').toUpperCase();
    const position = Number(inputs.position);
    if (!Number.isSafeInteger(position) || position < 1 || position > sequence.length) {
      throw new Error(`Position must be between 1 and ${sequence.length}.`);
    }
    const length = Number(inputs.length) || 1;
    if (!Number.isSafeInteger(length) || length < 1 || position + length - 1 > sequence.length) {
      throw new Error('Length must be at least 1 and stay within the record.');
    }
    const replacement = (inputs.replacement || '').trim()
      ? CloningOperations.cleanSequence(inputs.replacement, 'Replacement bases')
      : '';
    const start = position - 1;
    const product = sequence.slice(0, start) + replacement + sequence.slice(start + length);
    const offset = replacement.length - length;
    const features = [];
    let dropped = 0;
    let modified = 0;
    for (const feature of ctx.features || []) {
      if (feature.end < position) {
        features.push({ ...feature });
      } else if (feature.start > position + length - 1) {
        features.push({ ...feature, start: feature.start + offset, end: feature.end + offset });
      } else if (feature.start <= position && feature.end >= position + length - 1 && inputs.preserveContainingFeatures) {
        features.push({ ...feature, end: feature.end + offset });
        modified++;
      } else {
        dropped++;
      }
    }
    return {
      sequence: product,
      topology: ctx.topology,
      name: 'mutant',
      features,
      summary: [
        `Replaced ${length} bp at ${position} with ${replacement.length} bp (${replacement || 'deleted'})`,
        `${product.length.toLocaleString()} bp · ${features.length} annotation(s) kept${modified ? ` (${modified} edited)` : ''}, ${dropped} dropped`,
      ],
      detail: [],
    };
  }

  /**
   * Primer-based whole-plasmid site-directed mutagenesis (supports both
   * back-to-back Q5 SDM primers and overlapping QuikChange primers).
   * Correctly incorporates BOTH primer annealing regions (including internal
   * substitutions) and BOTH 5' tails, handles origin wrap-around, and remaps annotations.
   */
  static mutagenesisPrimers(inputs, ctx) {
    if (ctx.topology !== 'circular') {
      throw new Error('Primer-based mutagenesis needs a circular template; use site edit for linear records.');
    }
    const template = String(ctx.sequence || '').toUpperCase();
    const n = template.length;
    const forward = CloningOperations.cleanPrimer(inputs.forward, 'Forward');
    const reverse = CloningOperations.cleanPrimer(inputs.reverse, 'Reverse');
    const isExactComplementaryPair = forward === CloningOperations.reverseComplement(reverse);
    const fHits = CloningOperations.findPrimerSites(forward, template, { circular: true, ctx });
    const rHits = CloningOperations.findPrimerSites(reverse, template, { circular: true, ctx });
    let fHit = fHits[0];
    let rHit = rHits[0];

    // For complementary overlapping QuikChange primers, prefer full-length
    // internal-mismatch binding hits over 3'-anchored split-tail hits.
    if (isExactComplementaryPair) {
      const fullF = fHits.find(h => !h.tail && h.anneal === forward.length);
      const fullR = rHits.find(h => !h.tail && h.anneal === reverse.length);
      if (fullF && fullR && fullF.start === fullR.start && fullF.strand !== fullR.strand) {
        fHit = fullF;
        rHit = fullR;
      } else {
        const Designer = CloningOperations._getPrimerDesigner(ctx);
        if (Designer && typeof Designer.findBindingSites === 'function') {
          const searchTemplate = template + template.slice(0, Math.min(n, forward.length - 1));
          const maxMm = Math.max(4, Math.min(9, Math.ceil(forward.length * 0.2)));
          const fFullSites = Designer.findBindingSites(forward, searchTemplate, maxMm, { max3PrimeMismatches: 1 }).filter(
            s => s.start < n
          );
          if (fFullSites.length) {
            const best = fFullSites.sort((a, b) => (a.mismatches ?? 0) - (b.mismatches ?? 0) || (b.bindingScore ?? 0) - (a.bindingScore ?? 0))[0];
            const fStrand = best.strand === '-' ? 'bottom' : 'top';
            fHit = { strand: fStrand, start: best.start, anneal: forward.length, tail: '', mismatches: best.mismatches ?? 0, bindingScore: best.bindingScore ?? 90 };
            rHit = { strand: fStrand === 'top' ? 'bottom' : 'top', start: best.start, anneal: reverse.length, tail: '', mismatches: best.mismatches ?? 0, bindingScore: best.bindingScore ?? 90 };
          }
        }
      }
    }

    if (!fHit || !rHit) throw new Error('One of the primers does not bind this record.');

    const leftward = fHit.strand === 'bottom' ? { site: fHit, seq: forward } : rHit.strand === 'bottom' ? { site: rHit, seq: reverse } : null;
    const rightward = fHit.strand === 'top' ? { site: fHit, seq: forward } : rHit.strand === 'top' ? { site: rHit, seq: reverse } : null;
    if (!leftward || !rightward || leftward.site === rightward.site) {
      throw new Error('Mutagenic primers must bind opposite strands (one top, one bottom).');
    }

    const left = leftward.site; // bottom strand: annealing occupies [left.start, left.start + left.anneal), extends leftward
    const right = rightward.site; // top strand: annealing occupies [right.start, right.start + right.anneal), extends rightward
    const leftEnd5p = (left.start + left.anneal) % n; // 5' end of left annealing region on top coordinates
    const gapBetween5p = (right.start - leftEnd5p + n) % n;
    const overlapCheck = (leftEnd5p - right.start + n) % n;

    const isBackToBack = gapBetween5p <= Math.max(20, left.anneal + right.anneal);
    const isOverlapping = !isBackToBack && overlapCheck > 0 && overlapCheck <= Math.max(forward.length, reverse.length) + 10;

    if (!isBackToBack && !isOverlapping) {
      throw new Error(
        `${gapBetween5p} bp lie between the two primers' 5′ ends; mutagenic primers must abut (Q5 SDM) or overlap (QuikChange) at the mutation site.`
      );
    }

    let sequence;
    let summaryLine;
    let bodyStart;
    let bodyLen;

    if (isBackToBack) {
      // Top strand of amplicon = right primer (tail + right anneal) + template between right.3' and left.3' + rc(left primer: left anneal + left tail)
      const right3p = (right.start + right.anneal) % n;
      const betweenLen = (left.start - right3p + n) % n;
      const betweenSeq = CloningOperations._sliceSequence(template, right3p, right3p + betweenLen, true);
      sequence = rightward.seq + betweenSeq + CloningOperations.reverseComplement(leftward.seq);
      bodyStart = right.start;
      bodyLen = right.anneal + betweenLen + left.anneal;
      summaryLine = `Whole-plasmid Q5-style amplicon ${sequence.length.toLocaleString()} bp; ${gapBetween5p} bp deleted/replaced by primer tails (${right.tail.length} + ${left.tail.length} bp)`;
    } else {
      // QuikChange overlapping primers: right primer replaces [right.start, right.start + right.anneal)
      const right3p = (right.start + right.anneal) % n;
      const restLen = n - right.anneal;
      const restSeq = CloningOperations._sliceSequence(template, right3p, right3p + restLen, true);
      sequence = rightward.seq + restSeq;
      bodyStart = right.start;
      bodyLen = n;
      summaryLine = `Whole-plasmid QuikChange-style mutant ${sequence.length.toLocaleString()} bp (overlapping primers by ${overlapCheck} bp)`;
    }

    // Remap features relative to bodyStart shifted by right.tail.length
    const { mapped: features } = CloningOperations._mapFeaturesToFragment(
      ctx.features || [],
      n,
      bodyStart,
      Math.min(bodyLen, n),
      true,
      right.tail.length
    );

    const offTargetForwardHits = fHits.slice(1).filter(h => h.mismatches <= 2);
    const offTargetReverseHits = rHits.slice(1).filter(h => h.mismatches <= 2);

    return {
      sequence,
      topology: inputs.circularize === false ? 'linear' : 'circular',
      name: 'mutant',
      features,
      mode: isBackToBack ? 'back_to_back' : 'overlapping',
      primerBindingAudit: {
        forwardHits: fHits.length,
        reverseHits: rHits.length,
        offTargetForwardHits,
        offTargetReverseHits,
      },
      summary: [
        summaryLine,
        `Leftward primer tail ${left.tail || 'none'} · rightward primer tail ${right.tail || 'none'}`,
        inputs.circularize === false
          ? 'Linear product; ligate the ends to regenerate a circle.'
          : 'Product is a closed circle through the primer junction.',
      ],
      detail: [],
    };
  }

  /** Pick the vector backbone fragment intelligently (origin/marker first, fallback to largest). */
  static _selectBackboneFragment(fragments, strategy = 'marker', explicitIndex = null) {
    if (Number.isInteger(explicitIndex) && explicitIndex >= 0 && explicitIndex < fragments.length) {
      return fragments[explicitIndex];
    }
    if (strategy === 'marker') {
      const markerPattern = /\b(ori|rep_origin|colE1|p15A|pMB1|ampR|kanR|cmR|specR|bla|neo|cat|resistance)\b/i;
      const scored = fragments.map(frag => {
        const markerHits = (frag.features || []).filter(f =>
          markerPattern.test(`${f.type || ''} ${f.name || ''} ${f.qualifiers?.product || ''} ${f.qualifiers?.note || ''}`)
        ).length;
        return { frag, markerHits };
      });
      scored.sort((a, b) => b.markerHits - a.markerHits || b.frag.top.length - a.frag.top.length);
      if (scored[0]?.markerHits > 0) return scored[0].frag;
    }
    return fragments.slice().sort((a, b) => b.top.length - a.top.length)[0];
  }

  static restrictionCloning(inputs, ctx) {
    const enzymes = String(inputs.enzymes || '')
      .split(/[,\s]+/)
      .filter(Boolean);
    if (!enzymes.length) throw new Error('Enter at least one vector enzyme.');
    const insertEnzymesText = String(inputs.insertEnzymes || '').trim();
    const insertEnzymes = insertEnzymesText ? insertEnzymesText.split(/[,\s]+/).filter(Boolean) : enzymes;
    if (!ctx.sequence) throw new Error('Load a sequence record first.');

    const circular = ctx.topology === 'circular';
    const { events, fragments } = CloningOperations.digest(ctx.sequence, enzymes, {
      topology: ctx.topology,
      features: ctx.features || [],
    });

    const singleEnzymeCircular = circular && events.length === 1;
    if (!singleEnzymeCircular && events.length !== 2) {
      throw new Error(
        `Vector digestion produced ${events.length} cut(s); restriction/insertion cloning needs ${circular ? '1 (single-enzyme) or 2' : 'exactly 2'}.`
      );
    }

    let vectorPieces;
    if (circular) {
      const backbone = singleEnzymeCircular
        ? fragments[0]
        : CloningOperations._selectBackboneFragment(
            fragments,
            inputs.backboneStrategy || 'marker',
            inputs.backboneFragmentIndex
          );
      vectorPieces = [backbone];
    } else {
      vectorPieces = [fragments[0], fragments[2]];
    }

    const insertText = (inputs.insertSequence || '').trim();
    const insertSource = insertText
      ? CloningOperations.cleanSequence(insertText, 'Insert')
      : ctx.feature
        ? ctx.feature.sequence
        : null;
    if (!insertSource) {
      throw new Error('Paste an insert sequence (with the enzyme sites) or select a feature in the current tab.');
    }

    // Allow either pre-digested sticky-end insert (e.g. from annealOligos) or enzyme-digested insert
    let insert;
    if (inputs.preDigestedInsert && inputs.preDigestedInsert.leftEnd && inputs.preDigestedInsert.rightEnd) {
      insert = { ...inputs.preDigestedInsert, top: insertSource };
    } else {
      const insertTopology = inputs.insertTopology === 'circular' ? 'circular' : 'linear';
      const insertDigest = CloningOperations.digest(insertSource, insertEnzymes, {
        topology: insertTopology,
        features: inputs.insertFeatures || [],
      });
      if (insertDigest.events.length !== 2) {
        throw new Error(`Insert digestion produced ${insertDigest.events.length} cut(s); exactly 2 are required.`);
      }
      insert =
        insertTopology === 'circular'
          ? insertDigest.fragments.slice().sort((a, b) => a.top.length - b.top.length)[0]
          : insertDigest.fragments[1];
    }

    const vectorLeftPiece = vectorPieces[0];
    const vectorRightPiece = vectorPieces[vectorPieces.length - 1];

    const checkOrientation = frag => {
      const j1 = CloningOperations.endsPair(vectorLeftPiece.rightEnd, frag.leftEnd);
      const j2 = CloningOperations.endsPair(frag.rightEnd, vectorRightPiece.leftEnd);
      const scar1 =
        j1.compatible &&
        j1.kind === 'sticky' &&
        Boolean(vectorLeftPiece.cutEnzymes?.[1] && frag.cutEnzymes?.[0] && vectorLeftPiece.cutEnzymes[1] !== frag.cutEnzymes[0]);
      const scar2 =
        j2.compatible &&
        j2.kind === 'sticky' &&
        Boolean(frag.cutEnzymes?.[1] && vectorRightPiece.cutEnzymes?.[0] && frag.cutEnzymes[1] !== vectorRightPiece.cutEnzymes[0]);
      return { valid: j1.compatible && j2.compatible, first: { ...j1, scar: scar1 }, second: { ...j2, scar: scar2 } };
    };

    const forwardCheck = checkOrientation(insert);
    const flippedInsert = CloningOperations.flipFragment(insert);
    const reverseCheck = checkOrientation(flippedInsert);

    if (!forwardCheck.valid && !reverseCheck.valid) {
      const j1 = CloningOperations.endsPair(vectorLeftPiece.rightEnd, insert.leftEnd);
      const j1Rev = CloningOperations.endsPair(vectorLeftPiece.rightEnd, flippedInsert.leftEnd);
      if (!j1.compatible && !j1Rev.compatible) {
        throw new Error(
          'Insert and vector ends are incompatible at the first junction: no matching overhang or blunt pair.'
        );
      }
      throw new Error(
        'Insert and vector ends are incompatible at the second junction: no matching overhang or blunt pair.'
      );
    }

    const nonDirectional = forwardCheck.valid && reverseCheck.valid;
    const vectorSelfLigationRisk =
      circular && CloningOperations.endsPair(vectorLeftPiece.rightEnd, vectorLeftPiece.leftEnd).compatible;

    const reversed = !forwardCheck.valid || (nonDirectional && inputs.orientation === 'reverse');
    const chosenInsert = reversed ? flippedInsert : insert;
    const chosenCheck = reversed ? reverseCheck : forwardCheck;

    const warnings = [];
    if (nonDirectional) {
      warnings.push(
        'Both insert orientations have compatible ends (non-directional cloning: ~50% reverse insertion expected).'
      );
    }
    if (vectorSelfLigationRisk) {
      warnings.push(
        'Vector ends are self-compatible; treat linearized vector with phosphatase (rSAP/CIP) to prevent vector re-circularization.'
      );
    }
    if (chosenCheck.first.scar || chosenCheck.second.scar) {
      warnings.push('Compatible non-identical restriction ends ligated (hybrid scar site is no longer recleavable).');
    }

    // Build final sequence & exact feature coordinates:
    // Circular: [backbone, insert] → backbone stays at 1..backbone.len, insert at backbone.len+1..total
    // Linear: [left, insert, right] → left at 1..left.len, insert at left.len+1..+ins.len, right at +ins.len+1..total
    let sequence;
    let insertOffset;
    const features = [];

    if (circular) {
      sequence = vectorLeftPiece.top + chosenInsert.top;
      insertOffset = vectorLeftPiece.top.length;
      for (const f of vectorLeftPiece.features || []) {
        features.push({ ...f });
      }
    } else {
      sequence = vectorLeftPiece.top + chosenInsert.top + vectorRightPiece.top;
      insertOffset = vectorLeftPiece.top.length;
      const rightOffset = vectorLeftPiece.top.length + chosenInsert.top.length;
      for (const f of vectorLeftPiece.features || []) {
        features.push({ ...f });
      }
      for (const f of vectorRightPiece.features || []) {
        features.push({ ...f, start: rightOffset + f.start, end: rightOffset + f.end });
      }
    }

    const totalVectorFeatures = (ctx.features || []).length;
    const keptVectorFeatures = features.length;
    const dropped = Math.max(0, totalVectorFeatures - keptVectorFeatures);

    // Preserve insert features if provided, else synthesize feature from ctx.feature
    if (chosenInsert.features?.length) {
      for (const f of chosenInsert.features) {
        features.push({ ...f, start: insertOffset + f.start, end: insertOffset + f.end });
      }
    } else if (ctx.feature) {
      features.push({
        type: ctx.feature.type || 'misc_feature',
        name: ctx.feature.name || 'insert',
        start: insertOffset + 1,
        end: insertOffset + chosenInsert.top.length,
        strand: reversed ? -(ctx.feature.strand || 1) : ctx.feature.strand || 1,
      });
    }

    return {
      sequence,
      topology: circular ? 'circular' : 'linear',
      name: 'construct',
      features,
      reversed,
      nonDirectional,
      vectorSelfLigationRisk,
      ligationKind: chosenCheck.first.kind,
      hasHybridScar: Boolean(chosenCheck.first.scar || chosenCheck.second.scar),
      insertInterval: { start: insertOffset + 1, end: insertOffset + chosenInsert.top.length },
      warnings,
      summary: [
        `${ctx.chromosome || 'record'} cut by ${enzymes.join('/')} → vector piece(s) ${vectorPieces
          .map(piece => piece.top.length.toLocaleString())
          .join(' + ')} bp`,
        `Insert ${chosenInsert.top.length.toLocaleString()} bp${reversed ? ' (reverse orientation)' : ''}, ${chosenCheck.first.kind} ligation` +
          (nonDirectional ? ' (non-directional)' : ''),
        `Product ${sequence.length.toLocaleString()} bp · ${features.length} annotation(s) kept, ${dropped} dropped`,
      ],
      detail: [
        `Cut positions (top strand): ${events.map(event => event.t).join(', ')}`,
        ...warnings,
      ],
    };
  }

  static ligate(inputs) {
    const topology = inputs.topology === 'circular' ? 'circular' : 'linear';
    const blocks = CloningOperations.parseFragments(
      inputs.fragments,
      topology === 'circular' ? 1 : 2,
      'Ligation fragments'
    );
    let offset = 0;
    const features = [];
    for (const block of blocks) {
      for (const f of block.features || []) {
        features.push({ ...f, start: offset + f.start, end: offset + f.end });
      }
      offset += block.seq.length;
    }
    const sequence = blocks.map(block => block.seq).join('');
    if (sequence.length < 2) throw new Error('The ligation product is too short.');
    return {
      sequence,
      topology,
      name: 'ligation',
      features,
      warnings:
        blocks.length > 1
          ? ['Blunt-end ligation is non-directional; verify insert orientation after transformation.']
          : [],
      summary: [
        `${blocks.length} blunt fragment(s) joined in the order entered`,
        `${sequence.length.toLocaleString()} bp · ${topology}`,
        'Pasted fragments ligate as blunt ends; excise defined sticky ends in the restriction topic instead.',
      ],
      detail: blocks.map(block => `${block.name}: ${block.length.toLocaleString()} bp`),
    };
  }

  static overhangInsertion(inputs, ctx) {
    const vector = CloningOperations.cleanSequence(inputs.vector, 'Vector');
    const insert = (inputs.insertSequence || '').trim()
      ? CloningOperations.cleanSequence(inputs.insertSequence, 'Insert')
      : ctx.feature
        ? ctx.feature.sequence
        : ctx.sequence || null;
    if (!insert) throw new Error('Paste an insert sequence, select a feature, or load a record first.');
    const pair = { A: 'T', T: 'A', G: 'C', C: 'G' };
    const insertEnd = inputs.insertEnd || 'A';
    const vectorEnd = inputs.vectorEnd || 'T';
    const valid = insertEnd === 'blunt' ? vectorEnd === 'blunt' : pair[insertEnd] === vectorEnd;
    if (!valid) throw new Error(`Insert end "${insertEnd}" does not pair with vector end "${vectorEnd}".`);
    const vectorOverhang = vectorEnd === 'blunt' ? '' : vectorEnd;
    const insertOverhang = insertEnd === 'blunt' ? '' : insertEnd;
    const sequence = vector + vectorOverhang + insert + insertOverhang;
    const label =
      insertEnd === 'blunt'
        ? 'TOPO blunt'
        : insertEnd === 'A' && vectorEnd === 'T'
          ? 'TA'
          : `${vectorEnd}/${insertEnd}`;
    return {
      sequence,
      topology: 'circular',
      name: insertEnd === 'blunt' ? 'topo-blunt' : insertEnd === 'A' ? 'ta-clone' : 'overhang-clone',
      nonDirectional: true,
      warnings: [`${label} cloning is non-directional (~50% reverse insertion); screen orientation by colony PCR or sequencing.`],
      summary: [
        `${label} cloning: insert ${insert.length.toLocaleString()} bp into linear vector ${vector.length.toLocaleString()} bp`,
        `${insertEnd === 'blunt' ? 'Blunt ends join directly' : `Each junction contributes one ${vectorEnd}-${insertEnd} base pair`}`,
        `Circular product ${sequence.length.toLocaleString()} bp`,
      ],
      detail: [],
    };
  }

  /**
   * Anneal two complementary oligos, capturing exact protruding 5'/3' sticky overhangs
   * so the annealed duplex can be directly ligated into restriction/Golden Gate vectors
   * (e.g. CRISPR sgRNA, shRNA, linkers).
   */
  static annealOligos(inputs, ctx = null) {
    const a = CloningOperations.cleanPrimer(inputs.oligo1, 'Oligo 1');
    const b = CloningOperations.cleanPrimer(inputs.oligo2, 'Oligo 2');
    const rcB = CloningOperations.reverseComplement(b);
    const maxMismatches = Number(inputs.maxMismatches) || 0;
    const minAnneal = Math.max(8, Math.floor(Math.min(a.length, b.length) * 0.6));
    let best = null;
    for (let shift = -(b.length - minAnneal); shift <= a.length - minAnneal; shift++) {
      let overlap = 0;
      let mismatch = 0;
      for (let i = Math.max(0, shift); i < Math.min(a.length, shift + b.length); i++) {
        overlap++;
        if (a[i] !== rcB[i - shift]) mismatch++;
      }
      if (
        overlap >= minAnneal &&
        mismatch <= maxMismatches &&
        (!best || overlap > best.overlap || (overlap === best.overlap && mismatch < best.mismatch))
      ) {
        best = { overlap, mismatch, shift };
      }
    }
    if (!best) {
      throw new Error(
        `The oligos are not complementary over at least ${minAnneal} nt (max ${maxMismatches} mismatch${maxMismatches === 1 ? '' : 'es'}).`
      );
    }

    // shift = position of rcB[0] relative to a[0]
    // Left overhang:
    //   shift > 0 → a starts before rcB → top strand has 5' overhang a.slice(0, shift)
    //   shift < 0 → rcB starts before a → bottom strand has 3' overhang (top missing -shift bases)
    const leftEnd =
      best.shift > 0
        ? { len: best.shift, strand: 'top', polarity: "5'_overhang", seq: a.slice(0, best.shift), enzyme: null }
        : best.shift < 0
          ? {
              len: -best.shift,
              strand: 'bottom',
              polarity: "3'_overhang",
              seq: b.slice(b.length + best.shift),
              enzyme: null,
            }
          : { len: 0, strand: null, polarity: 'blunt', seq: '', enzyme: null };

    // Right overhang:
    const rightDiff = best.shift + b.length - a.length;
    const rightEnd =
      rightDiff > 0
        ? {
            len: rightDiff,
            strand: 'bottom',
            polarity: "5'_overhang",
            seq: b.slice(0, rightDiff),
            enzyme: null,
          }
        : rightDiff < 0
          ? {
              len: -rightDiff,
              strand: 'top',
              polarity: "3'_overhang",
              seq: a.slice(a.length + rightDiff),
              enzyme: null,
            }
          : { len: 0, strand: null, polarity: 'blunt', seq: '', enzyme: null };

    const Designer = CloningOperations._getPrimerDesigner(ctx);
    const duplexCore = a.slice(Math.max(0, best.shift), Math.min(a.length, best.shift + b.length));
    const tm =
      Designer && typeof Designer.calculateTm === 'function' ? Number(Designer.calculateTm(duplexCore).toFixed(1)) : null;

    const gc = (((a.match(/[GC]/g) || []).length / a.length) * 100).toFixed(1);
    const detail = [];
    if (leftEnd.len > 0) detail.push(`Left end: ${leftEnd.polarity} (${leftEnd.strand} strand, 5′→3′ ${leftEnd.seq})`);
    if (rightEnd.len > 0) detail.push(`Right end: ${rightEnd.polarity} (${rightEnd.strand} strand, 5′→3′ ${rightEnd.seq})`);

    return {
      sequence: a,
      topStrand: a,
      bottomStrand: b,
      duplexCore,
      leftEnd,
      rightEnd,
      tm,
      topology: 'linear',
      name: 'annealed-oligos',
      summary: [
        `Duplex ${a.length.toLocaleString()} bp (top strand = oligo 1)`,
        `${best.overlap} nt annealed, ${best.mismatch} mismatch(es)` + (tm !== null ? `, core Tm ${tm}°C` : ''),
        `Oligo 1 GC ${gc}%` + (leftEnd.len || rightEnd.len ? ` · overhangs L:${leftEnd.seq || 'blunt'} / R:${rightEnd.seq || 'blunt'}` : ''),
      ],
      detail,
    };
  }

  static findCore(sequence, core, label) {
    const rc = CloningOperations.reverseComplement(core);
    const hits = CloningOperations.findMotif(sequence, core, null)
      .map(hit => ({ index: hit.index, strand: 'top' }))
      .concat(CloningOperations.findMotif(sequence, rc, null).map(hit => ({ index: hit.index, strand: 'bottom' })));
    if (!hits.length) throw new Error(`No ${label} crossover core was found in the sequence.`);
    if (hits.length > 1) {
      throw new Error(
        `Found ${hits.length} ${label} crossover cores (positions ${hits.map(hit => hit.index + 1).join(', ')}); exactly one is required.`
      );
    }
    return hits[0];
  }

  /** Rotate a circular Gateway molecule so core1 reads forward at [0,15). */
  static normalizeGateway(sequence, label, features = []) {
    const core1 = CloningOperations.findCore(sequence, CloningOperations.CORE1, `${label} #1`);
    let seq = sequence;
    let normFeatures = (features || []).map(f => ({ ...f }));
    const n = seq.length;
    if (core1.strand === 'bottom') {
      seq = CloningOperations.reverseComplement(seq);
      normFeatures = normFeatures.map(f => ({
        ...f,
        start: n - f.end + 1,
        end: n - f.start + 1,
        strand: f.strand === -1 || f.strand === '-' ? 1 : -1,
      }));
    }
    const start = seq.indexOf(CloningOperations.CORE1);
    if (start === -1) throw new Error(`${label}: internal core normalization failed.`);
    const rotated = seq.slice(start) + seq.slice(0, start);
    const rotatedFeatures = CloningOperations._mapFeaturesToFragment(normFeatures, n, start, n, true, 0).mapped;
    const core2 = CloningOperations.findCore(rotated, CloningOperations.CORE2, `${label} #2`);
    if (core2.strand !== 'bottom') {
      throw new Error(
        `${label}: the second att site is not antiparallel to the first, so this layout is not a supported Gateway cassette.`
      );
    }
    return { sequence: rotated, core2Start: core2.index, features: rotatedFeatures };
  }

  static gateway(inputs, ctx) {
    const reaction = inputs.reaction === 'LR' ? 'LR' : 'BP';
    const partnerText = (inputs.vectorSequence || '').trim();
    const partner = partnerText
      ? {
          sequence: CloningOperations.cleanSequence(
            partnerText,
            reaction === 'BP' ? 'Donor vector' : 'Destination vector'
          ),
          label: 'pasted vector',
          features: inputs.vectorFeatures || [],
        }
      : ctx.sequence
        ? { sequence: ctx.sequence, label: ctx.chromosome || 'current record', features: ctx.features || [] }
        : null;
    if (!partner) throw new Error('Paste a donor/destination vector sequence or load it as the current record.');
    const insertText = (inputs.insertSequence || '').trim();
    const insert = insertText
      ? {
          sequence: CloningOperations.cleanSequence(insertText, reaction === 'BP' ? 'attB insert' : 'Entry clone'),
          label: 'pasted sequence',
          features: inputs.insertFeatures || [],
        }
      : ctx.feature
        ? { sequence: ctx.feature.sequence, label: 'selected feature', features: [] }
        : null;
    if (!insert) {
      throw new Error('Paste the attB insert / entry clone sequence or select a feature in the current tab.');
    }
    return reaction === 'BP'
      ? CloningOperations.gatewayBP(insert, partner)
      : CloningOperations.gatewayLR(insert, partner);
  }

  static anchorProduct(product, anchors) {
    const found = {};
    for (const [key, motif] of Object.entries(anchors)) {
      const first = product.indexOf(motif);
      if (first === -1 || product.indexOf(motif, first + 1) !== -1) {
        throw new Error(`Gateway internal check failed: the ${key} junction is not unique in the product.`);
      }
      found[key] = first;
    }
    return found;
  }

  static gatewayBP(insertSource, donorSource) {
    const insert = insertSource.sequence;
    const a1 = insert.indexOf(CloningOperations.ATT_B1);
    const a2 = insert.indexOf(CloningOperations.reverseComplement(CloningOperations.ATT_B2));
    if (a1 === -1 || a2 === -1 || a2 < a1) {
      throw new Error(
        'The insert must read attB1 … attB2 in one orientation; the original Invitrogen adapters were not found.'
      );
    }
    const donor = CloningOperations.normalizeGateway(donorSource.sequence, 'Donor vector', donorSource.features || []);
    const d = donor.core2Start;
    const donorSeq = donor.sequence;
    const backboneStart = d + 15 + CloningOperations.P2L_ARM;
    const backboneLen = donorSeq.length - backboneStart;
    const entry =
      donorSeq.slice(backboneStart) +
      donorSeq.slice(0, 15) +
      insert.slice(a1 + 20, a2 + 5) +
      donorSeq.slice(d, backboneStart);
    const anchors = CloningOperations.anchorProduct(entry, {
      attL1: donorSeq.slice(-10) + CloningOperations.CORE1 + 'AGGCT',
      attL2: 'ACCCA' + CloningOperations.reverseComplement(CloningOperations.CORE2) + donorSeq.slice(d + 15, d + 20),
    });
    const core1At = anchors.attL1 + 10;
    const rcCore2At = anchors.attL2 + 5;
    const preservedBackbone = CloningOperations._mapFeaturesToFragment(
      donor.features,
      donorSeq.length,
      backboneStart,
      backboneLen,
      false,
      0
    ).mapped;
    const features = [
      { type: 'misc_recomb', name: 'attL1', start: Math.max(1, core1At - 80 + 1), end: core1At + 20, strand: 1 },
      { type: 'misc_feature', name: 'insert', start: core1At + 21, end: rcCore2At - 5, strand: 1 },
      {
        type: 'misc_recomb',
        name: 'attL2',
        start: rcCore2At - 5 + 1,
        end: Math.min(entry.length, rcCore2At + 95),
        strand: -1,
      },
      ...preservedBackbone,
    ];
    return {
      sequence: entry,
      topology: 'circular',
      name: 'entry-clone',
      features,
      summary: [
        `BP reaction: ${insertSource.label} insert (${(a2 + 5 - a1).toLocaleString()} bp attB1→attB2) × ${donorSource.label}`,
        `Entry clone ${entry.length.toLocaleString()} bp flanked by attL1/attL2; the ccdB cassette leaves as the byproduct`,
        `Crossover cores ${CloningOperations.CORE1} / ${CloningOperations.CORE2} are preserved verbatim`,
      ],
      detail: ['Byproduct (not built): ccdB cassette flanked by attR1/attL2. Select entry clones on kanamycin.'],
    };
  }

  static gatewayLR(entrySource, destinationSource) {
    const entry = CloningOperations.normalizeGateway(entrySource.sequence, 'Entry clone', entrySource.features || []);
    const l2 = entry.core2Start;
    const entrySeq = entry.sequence;
    const cargo = entrySeq.slice(15, l2);
    if (!cargo.startsWith('AGGCT') || !cargo.endsWith('ACCCA')) {
      throw new Error(
        'This record does not look like an entry clone: the cargo is not flanked by attL1…attL2 junctions.'
      );
    }
    const destination = CloningOperations.normalizeGateway(
      destinationSource.sequence,
      'Destination vector',
      destinationSource.features || []
    );
    const v2 = destination.core2Start;
    const destSeq = destination.sequence;
    const backboneStart = v2 + 21;
    const backboneLen = destSeq.length - backboneStart;
    const expression = destSeq.slice(backboneStart) + destSeq.slice(0, 15) + cargo + destSeq.slice(v2, backboneStart);
    const anchors = CloningOperations.anchorProduct(expression, {
      attB1: destSeq.slice(-5) + CloningOperations.CORE1 + 'AGGCT',
      attB2: 'ACCCA' + CloningOperations.reverseComplement(CloningOperations.CORE2) + destSeq.slice(v2 + 15, v2 + 21),
    });
    const core1At = anchors.attB1 + 5;
    const rcCore2At = anchors.attB2 + 5;
    const preservedBackbone = CloningOperations._mapFeaturesToFragment(
      destination.features,
      destSeq.length,
      backboneStart,
      backboneLen,
      false,
      0
    ).mapped;
    const features = [
      { type: 'misc_recomb', name: 'attB1', start: Math.max(1, core1At - 5 + 1), end: core1At + 20, strand: 1 },
      { type: 'misc_feature', name: 'cargo', start: core1At + 21, end: rcCore2At - 5, strand: 1 },
      {
        type: 'misc_recomb',
        name: 'attB2',
        start: rcCore2At - 5 + 1,
        end: Math.min(expression.length, rcCore2At + 21),
        strand: -1,
      },
      ...preservedBackbone,
    ];
    return {
      sequence: expression,
      topology: 'circular',
      name: 'expression-clone',
      features,
      summary: [
        `LR reaction: entry-clone cargo ${(cargo.length - 10).toLocaleString()} bp × ${destinationSource.label}`,
        `Expression clone ${expression.length.toLocaleString()} bp flanked by attB1/attB2; the ccdB cassette leaves as the byproduct`,
        `Crossover cores ${CloningOperations.CORE1} / ${CloningOperations.CORE2} are preserved verbatim`,
      ],
      detail: ['Byproduct (not built): ccdB cassette flanked by attP1/attP2. Select against ccdB-sensitive strains.'],
    };
  }

  static run(topicId, inputs, ctx = {}) {
    switch (topicId) {
      case 'restriction_insertion':
        return CloningOperations.restrictionCloning(inputs, ctx);
      case 'golden_gate':
        return CloningOperations.goldenGate(inputs, ctx);
      case 'linear_ligation':
        return CloningOperations.ligate(inputs);
      case 'pcr':
        return CloningOperations.pcr(inputs, ctx);
      case 'overlap_pcr':
        return CloningOperations.overlapAssembly(inputs.fragments, {
          minOverlap: Number(inputs.minOverlap) || 15,
          topology: inputs.topology === 'circular' ? 'circular' : 'linear',
          method: 'overlap_pcr',
          ctx,
        });
      case 'gibson':
      case 'nebuilder':
        return CloningOperations.overlapAssembly(inputs.fragments, {
          minOverlap: Number(inputs.minOverlap) || 20,
          topology: inputs.topology === 'linear' ? 'linear' : 'circular',
          method: topicId,
          ctx,
        });
      case 'in_fusion':
        return CloningOperations.overlapAssembly(inputs.fragments, {
          minOverlap: Number(inputs.minOverlap) || 15,
          topology: inputs.topology === 'linear' ? 'linear' : 'circular',
          method: 'in_fusion',
          ctx,
        });
      case 'mutagenesis':
        return CloningOperations.mutagenesis(inputs, ctx);
      case 'gateway':
        return CloningOperations.gateway(inputs, ctx);
      case 'ta_gc':
      case 'topo':
        return CloningOperations.overhangInsertion(inputs, ctx);
      case 'anneal':
        return CloningOperations.annealOligos(inputs, ctx);
      default:
        throw new Error('This topic has no sequence simulation.');
    }
  }

  /** Minimal GenBank writer whose output parses with the application's own importer. */
  static toGenBank(product) {
    const { name, sequence, topology, features = [] } = product;
    const date = new Date();
    const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
    const stamp = `${String(date.getDate()).padStart(2, '0')}-${months[date.getMonth()]}-${date.getFullYear()}`;
    const locusName = (name || 'product').replace(/\s+/g, '_').slice(0, 16);
    const lines = [
      `LOCUS       ${locusName.padEnd(16)} ${String(sequence.length).padStart(9)} bp    DNA     ${topology} SYN ${stamp}`,
      `DEFINITION  ${locusName} (in-silico simulation result).`,
      `ACCESSION   ${locusName}`,
      `VERSION     ${locusName}`,
      `KEYWORDS    .`,
      ...(/^cst_[a-z0-9_]+$/i.test(product.constructId || '') ? [`COMMENT     CodeXomics product ${product.constructId}`] : []),
      `SOURCE      .`,
      `  ORGANISM  .`,
      `            .`,
      `FEATURES             Location/Qualifiers`,
      `     source          1..${sequence.length}`,
      `                     /organism="${locusName}"`,
      `                     /note="Derived by an in-silico Actions simulation; no experimental protocol is involved."`,
    ];
    for (const feature of features) {
      const start = Math.max(1, Math.min(feature.start, sequence.length));
      const end = Math.max(start, Math.min(feature.end, sequence.length));
      const location = feature.strand === -1 || feature.strand === '-' ? `complement(${start}..${end})` : `${start}..${end}`;
      lines.push(`     ${(feature.type || 'misc_feature').slice(0, 16).padEnd(16)} ${location}`);
      if (feature.name) lines.push(`                     /label="${feature.name}"`);
      if (feature.note) lines.push(`                     /note="${feature.note}"`);
    }
    lines.push(`ORIGIN`);
    for (let offset = 0; offset < sequence.length; offset += 60) {
      const chunk = sequence.slice(offset, offset + 60).toLowerCase();
      lines.push(`${String(offset + 1).padStart(9)} ${chunk.replace(/(.{10})/g, '$1 ').trim()}`);
    }
    lines.push(`//`);
    return lines.join('\n');
  }

  static toFasta(product) {
    const header = `>${product.name || 'product'} ${product.summary ? product.summary[0] : ''}`.trim();
    const body = (product.sequence.match(/.{1,60}/g) || []).join('\n');
    return `${header}\n${body}\n`;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = CloningOperations;
}
if (typeof window !== 'undefined') {
  window.CloningOperations = CloningOperations;
}

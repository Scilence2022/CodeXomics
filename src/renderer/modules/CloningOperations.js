'use strict';

/**
 * CloningOperations - In-silico molecular cloning engine for the Actions panel.
 *
 * Pure sequence algebra with no DOM or genome-browser access. Every method reads
 * the sequences it is handed and returns a NEW derived product; source records
 * and files are never modified. Restriction fragments are tracked as top-strand
 * spans plus signed end metadata so sticky-end ligation stays exact. The Gateway
 * reactions swap arms around the two att-site crossover cores
 * (TTTGTACAAAAAAGC / TTTGTACAAGAAAGC); the arm-swap geometry was verified against
 * annotated entry, donor, destination and expression clone records, and
 * attB1/attB2 use the original Invitrogen adapters.
 */
class CloningOperations {
  static COMPLEMENT = Object.freeze({ A: 'T', T: 'A', G: 'C', C: 'G', N: 'N' });
  static CORE1 = 'TTTGTACAAAAAAGC';
  static CORE2 = 'TTTGTACAAGAAAGC';
  static ATT_B1 = 'ACAAGTTTGTACAAAAAAGCAGGCT';
  static ATT_B2 = 'ACCACTTTGTACAAGAAAGCTGGGT';
  static P2L_ARM = 80; // canonical attP2 left-arm length, verified against annotated donors

  static reverseComplement(sequence) {
    const map = CloningOperations.COMPLEMENT;
    return sequence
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

  /** Cut events on the top coordinate line: t = top-strand boundary, b = bottom-strand boundary. */
  static findCuts(sequence, enzymeNames, database) {
    const events = [];
    for (const name of enzymeNames) {
      const enzyme = CloningOperations.resolveEnzyme(name, database);
      const { recognition, topCut, bottomCut } = enzyme;
      for (const hit of CloningOperations.findMotif(sequence, recognition, database)) {
        events.push({ t: hit.index + topCut, b: hit.index + bottomCut, enzyme: enzyme.name, site: hit.site });
      }
      const reverse = database.reverseComplementIUPAC(recognition);
      if (reverse !== recognition) {
        const len = recognition.length;
        for (const hit of CloningOperations.findMotif(sequence, reverse, database)) {
          events.push({
            t: hit.index + len - bottomCut,
            b: hit.index + len - topCut,
            enzyme: enzyme.name,
            site: hit.site,
          });
        }
      }
    }
    return events.sort((a, b) => a.t - b.t || a.b - b.b);
  }

  /**
   * End metadata for the fragment boundary at a cut. `side` selects which of the
   * two fragments meeting at the cut is described. `overhang` is the protruding
   * single-strand length; `seq` is that protrusion read 5'→3' on its own strand.
   */
  static endFromCut(top, cut, side) {
    const { t, b } = cut;
    if (t === b) return { len: 0, strand: null, seq: '' };
    const bases = top.slice(Math.min(t, b), Math.max(t, b));
    if (side === 'left') {
      return t < b
        ? { len: b - t, strand: 'top', seq: bases } // this fragment's top starts with a 5' overhang
        : { len: t - b, strand: 'bottom', seq: CloningOperations.reverseComplement(bases) };
    }
    return t < b
      ? { len: b - t, strand: 'bottom', seq: CloningOperations.reverseComplement(bases) }
      : { len: t - b, strand: 'top', seq: bases };
  }

  /** Digest into fragments whose top strands cover every base exactly once. */
  static digest(sequence, enzymeNames, { topology = 'circular', database } = {}) {
    const db = database || CloningOperations.enzymeDatabase();
    const events = CloningOperations.findCuts(sequence, enzymeNames, db);
    if (events.length === 0) throw new Error(`No ${enzymeNames.join('/')} site found in this sequence.`);
    const n = sequence.length;
    const boundaries =
      topology === 'circular' ? events : [{ t: 0, b: 0, terminal: true }, ...events, { t: n, b: n, terminal: true }];
    const pairs = topology === 'circular' ? boundaries.length : boundaries.length - 1;
    const fragments = [];
    for (let i = 0; i < pairs; i++) {
      const startCut = boundaries[i];
      const endCut = boundaries[(i + 1) % boundaries.length];
      const start = startCut.terminal ? 0 : startCut.t;
      const end = endCut.terminal ? n : endCut.t;
      const circularWrap = end < start;
      const top = circularWrap ? sequence.slice(start) + sequence.slice(0, end) : sequence.slice(start, end);
      fragments.push({
        top,
        start,
        end: circularWrap ? end + n : end,
        circularWrap,
        leftEnd: startCut.terminal
          ? { len: 0, strand: null, seq: '' }
          : CloningOperations.endFromCut(sequence, startCut, 'left'),
        rightEnd: endCut.terminal
          ? { len: 0, strand: null, seq: '' }
          : CloningOperations.endFromCut(sequence, endCut, 'right'),
        cutEnzymes: [
          startCut.terminal ? 'record end' : startCut.enzyme,
          endCut.terminal ? 'record end' : endCut.enzyme,
        ],
      });
    }
    return { events, fragments };
  }

  /** Can the right end of the left fragment anneal to the left end of the right fragment? */
  static endsPair(leftEnd, rightStartEnd) {
    const a = leftEnd;
    const b = rightStartEnd;
    if (a.len === 0 && b.len === 0) return { compatible: true, kind: 'blunt' };
    if (a.len === 0 || b.len === 0) return { compatible: false };
    if (a.len !== b.len) return { compatible: false };
    if (a.strand === b.strand) return { compatible: false };
    return { compatible: a.seq === CloningOperations.reverseComplement(b.seq), kind: 'sticky' };
  }

  static flipFragment(fragment) {
    return {
      top: CloningOperations.reverseComplement(fragment.top),
      leftEnd: {
        len: fragment.rightEnd.len,
        strand: fragment.rightEnd.strand === 'top' ? 'bottom' : 'top',
        seq: CloningOperations.reverseComplement(fragment.rightEnd.seq),
      },
      rightEnd: {
        len: fragment.leftEnd.len,
        strand: fragment.leftEnd.strand === 'top' ? 'bottom' : 'top',
        seq: CloningOperations.reverseComplement(fragment.leftEnd.seq),
      },
    };
  }

  /** Parse multi-FASTA or bare newline-separated fragments. */
  /** Parse multi-FASTA or one-sequence-per-line fragments. Wrapped FASTA lines are joined. */
  static parseFragments(text, minCount, name) {
    if (typeof text !== 'string' || !text.trim())
      throw new Error(`${name || 'Fragments'}: paste at least ${minCount} sequence(s).`);
    const blocks = [];
    let current = null;
    let headerJustOpened = false;
    for (const rawLine of text.split(/[\r\n]+/)) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;
      if (/^>/.test(trimmed)) {
        current = { name: trimmed.slice(1) || `fragment ${blocks.length + 1}`, seq: '' };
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
      return { name: block.name, seq, length: seq.length };
    });
    if (parsed.length < minCount) throw new Error(`${name || 'Fragments'}: paste at least ${minCount} sequence(s).`);
    return parsed;
  }

  /** Largest unique terminal overlap ≥ minOverlap between a's suffix and b's prefix (either orientation). */
  static terminalOverlap(a, b, minOverlap) {
    const maxScan = Math.min(80, a.length, b.length);
    const occursOnce = (needle, hay) => hay.split(needle).length === 2;
    for (let len = maxScan; len >= minOverlap; len--) {
      const suffix = a.slice(a.length - len);
      const prefix = b.slice(0, len);
      if (suffix === prefix && occursOnce(suffix, b) && occursOnce(prefix, a)) {
        return { length: len, reversed: false };
      }
      const suffixB = b.slice(b.length - len);
      const rcSuffixB = CloningOperations.reverseComplement(suffixB);
      if (suffix === rcSuffixB && occursOnce(suffixB, b) && occursOnce(suffix, a)) {
        return { length: len, reversed: true };
      }
    }
    return null;
  }

  static overlapAssembly(fragmentsInput, { minOverlap, topology }) {
    const pieces = CloningOperations.parseFragments(fragmentsInput, 2, 'Assembly fragments');
    const junctions = [];
    for (let i = 0; i < pieces.length - 1; i++) {
      const overlap = CloningOperations.terminalOverlap(pieces[i].seq, pieces[i + 1].seq, minOverlap);
      if (!overlap) {
        throw new Error(
          `No unique terminal overlap of at least ${minOverlap} bp joins "${pieces[i].name}" to "${pieces[i + 1].name}".`
        );
      }
      if (overlap.reversed) {
        pieces[i + 1].seq = CloningOperations.reverseComplement(pieces[i + 1].seq);
        pieces[i + 1].name += ' (reverse complement)';
      }
      pieces[i + 1].seq = pieces[i + 1].seq.slice(overlap.length);
      junctions.push(`${pieces[i].name} → ${pieces[i + 1].name}: ${overlap.length} bp`);
    }
    let sequence = pieces.map(piece => piece.seq).join('');
    if (topology === 'circular') {
      const closing = CloningOperations.terminalOverlap(pieces[pieces.length - 1].seq, pieces[0].seq, minOverlap);
      if (!closing || closing.reversed) {
        throw new Error(
          `No unique overlap of at least ${minOverlap} bp closes "${pieces[pieces.length - 1].name}" back onto "${pieces[0].name}".`
        );
      }
      sequence = sequence.slice(0, sequence.length - closing.length);
      junctions.push(`${pieces[pieces.length - 1].name} → ${pieces[0].name}: ${closing.length} bp (closes the circle)`);
    }
    const gc = (((sequence.match(/[GC]/g) || []).length / Math.max(1, sequence.length)) * 100).toFixed(1);
    return {
      sequence,
      topology,
      name: 'assembly',
      summary: [
        `${pieces.length} fragments joined; overlaps ${junctions.map(line => line.split(': ')[1]).join(', ')}`,
        `${sequence.length.toLocaleString()} bp · ${topology} · GC ${gc}%`,
      ],
      detail: junctions,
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

  static pcr(inputs, ctx) {
    const forward = CloningOperations.cleanPrimer(inputs.forward, 'Forward');
    const reverse = CloningOperations.cleanPrimer(inputs.reverse, 'Reverse');
    const circular = ctx.topology === 'circular';
    const template = ctx.sequence;
    const fHits = CloningOperations.findPrimerSites(forward, template, { circular, ctx });
    const rHits = CloningOperations.findPrimerSites(reverse, template, { circular, ctx });
    if (!fHits.length || !rHits.length) {
      const missing =
        !fHits.length && !rHits.length ? 'either primer' : !fHits.length ? 'the forward primer' : 'the reverse primer';
      throw new Error(`No binding site was found on this record for ${missing} under the current binding stringency.`);
    }

    const buildPairs = (fwdList, revList) => {
      const pairs = [];
      for (const fSite of fwdList) {
        for (const rSite of revList) {
          const gap = (rSite.start - fSite.start + template.length) % template.length;
          if (gap > 0 && (circular || rSite.start > fSite.start)) {
            pairs.push({
              f: fSite,
              r: rSite,
              gap,
              score: (fSite.bindingScore ?? 0) + (rSite.bindingScore ?? 0),
              mismatches: (fSite.mismatches ?? 0) + (rSite.mismatches ?? 0),
            });
          }
        }
      }
      return pairs.sort((a, b) => b.score - a.score || a.mismatches - b.mismatches || a.gap - b.gap);
    };

    const canonicalPairs = buildPairs(
      fHits.filter(site => site.strand === 'top'),
      rHits.filter(site => site.strand === 'bottom')
    );
    const candidates = canonicalPairs.length ? canonicalPairs : buildPairs(fHits, rHits);
    if (!candidates.length) throw new Error('The reverse primer has no binding site downstream of the forward primer.');
    const { f, r } = candidates[0];
    const bodyEnd = r.start + r.anneal;
    const wrapsOrigin = circular && r.start < f.start;
    const body = wrapsOrigin
      ? bodyEnd <= template.length
        ? template.slice(f.start) + template.slice(0, bodyEnd)
        : template.slice(f.start) + template + template.slice(0, bodyEnd - template.length)
      : bodyEnd <= template.length
        ? template.slice(f.start, bodyEnd)
        : template.slice(f.start) + template.slice(0, bodyEnd - template.length);
    const sequence =
      f.strand === 'top' && r.strand === 'bottom' && body.length >= f.anneal + r.anneal
        ? forward + body.slice(f.anneal, body.length - r.anneal) + CloningOperations.reverseComplement(reverse)
        : f.tail + body + CloningOperations.reverseComplement(r.tail);
    const features = (ctx.features || [])
      .filter(feature => feature.start - 1 >= f.start && feature.end <= bodyEnd)
      .map(feature => ({
        ...feature,
        start: feature.start - f.start + f.tail.length + 1,
        end: feature.end - f.start + f.tail.length,
      }));
    const location =
      circular && (wrapsOrigin || bodyEnd > template.length)
        ? `${f.start + 1}..${template.length},1..${bodyEnd > template.length ? bodyEnd - template.length : bodyEnd}`
        : `${f.start + 1}..${bodyEnd}`;
    const describe = (site, label) => {
      const parts = [`anneal ${site.anneal} nt`];
      if (site.mismatches > 0) parts.push(`${site.mismatches} mismatch${site.mismatches === 1 ? '' : 'es'}`);
      if (site.tail) parts.push(`5′ tail ${site.tail.length} nt`);
      return `${label} binds the ${site.strand} strand at ${site.start + 1} (${parts.join(', ')})`;
    };
    return {
      sequence,
      topology: 'linear',
      name: 'pcr-product',
      features,
      summary: [
        `Amplicon ${sequence.length.toLocaleString()} bp from ${ctx.chromosome || 'record'} ${location}`,
        describe(f, 'Forward'),
        describe(r, 'Reverse'),
        `${features.length} annotation(s) carried into the product`,
      ],
      detail: [],
    };
  }

  static mutagenesis(inputs, ctx) {
    if (inputs.mode === 'primers') return CloningOperations.mutagenesisPrimers(inputs, ctx);
    const sequence = ctx.sequence;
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
    for (const feature of ctx.features || []) {
      if (feature.end < position) {
        features.push({ ...feature });
      } else if (feature.start > position + length - 1) {
        features.push({ ...feature, start: feature.start + offset, end: feature.end + offset });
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
        `${product.length.toLocaleString()} bp · ${features.length} annotation(s) kept, ${dropped} dropped`,
      ],
      detail: [],
    };
  }

  static mutagenesisPrimers(inputs, ctx) {
    if (ctx.topology !== 'circular') {
      throw new Error('Primer-based mutagenesis needs a circular template; use site edit for linear records.');
    }
    const forward = CloningOperations.cleanPrimer(inputs.forward, 'Forward');
    const reverse = CloningOperations.cleanPrimer(inputs.reverse, 'Reverse');
    const f = CloningOperations.findPrimerSites(forward, ctx.sequence, { circular: true, ctx })[0];
    const r = CloningOperations.findPrimerSites(reverse, ctx.sequence, { circular: true, ctx })[0];
    if (!f || !r) throw new Error('One of the primers does not bind this record.');
    const leftward = f.strand === 'bottom' ? f : r.strand === 'bottom' ? r : null;
    const rightward = f.strand === 'top' ? f : r.strand === 'top' ? r : null;
    if (!leftward || !rightward || leftward === rightward) {
      throw new Error('Mutagenic primers must face away from each other: one binds each strand.');
    }
    const left = leftward; // its 3′ end sits at `start` and points toward decreasing coordinates
    const right = rightward;
    const excluded = (right.start - left.start + ctx.sequence.length) % ctx.sequence.length;
    if (excluded <= 0 || excluded > left.anneal + right.anneal + 10) {
      throw new Error(
        `${excluded} bp lie between the two primers' inner ends; mutagenic primers must abut at the mutation site.`
      );
    }
    const sequence = right.tail + ctx.sequence.slice(right.start) + ctx.sequence.slice(0, left.start);
    return {
      sequence,
      topology: inputs.circularize === false ? 'linear' : 'circular',
      name: 'mutant',
      summary: [
        `Whole-plasmid amplicon ${sequence.length.toLocaleString()} bp; ${excluded} bp between the primers are replaced by the primer tails`,
        `Leftward primer tail ${left.tail || 'none'} · rightward primer tail ${right.tail || 'none'}`,
        inputs.circularize === false
          ? 'Linear product; ligate the ends to regenerate a circle.'
          : 'Product is a closed circle through the primer junction.',
      ],
      detail: [],
    };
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
    const { events, fragments } = CloningOperations.digest(ctx.sequence, enzymes, { topology: ctx.topology });
    if (events.length !== 2) {
      throw new Error(
        `Vector digestion produced ${events.length} cut(s); restriction/insertion cloning needs exactly 2.`
      );
    }
    let vectorPieces;
    let pieceOrigin;
    if (circular) {
      const backbone = fragments.slice().sort((a, b) => b.top.length - a.top.length)[0];
      vectorPieces = [backbone];
      pieceOrigin = [0];
    } else {
      vectorPieces = [fragments[0], fragments[2]];
      pieceOrigin = [0, fragments[0].top.length];
    }
    const insertText = (inputs.insertSequence || '').trim();
    const insertSource = insertText
      ? CloningOperations.cleanSequence(insertText, 'Insert')
      : ctx.feature
        ? ctx.feature.sequence
        : null;
    if (!insertSource)
      throw new Error('Paste an insert sequence (with the enzyme sites) or select a feature in the current tab.');
    const insertDigest = CloningOperations.digest(insertSource, insertEnzymes, { topology: 'linear' });
    if (insertDigest.events.length !== 2) {
      throw new Error(`Insert digestion produced ${insertDigest.events.length} cut(s); exactly 2 are required.`);
    }
    const insert = insertDigest.fragments[1];
    let reversed = false;
    let first = CloningOperations.endsPair(vectorPieces[0].rightEnd, insert.leftEnd);
    if (!first.compatible) {
      const flipped = CloningOperations.flipFragment(insert);
      if (CloningOperations.endsPair(vectorPieces[0].rightEnd, flipped.leftEnd).compatible) {
        first = { compatible: true, kind: 'sticky' };
        reversed = true;
        insert.top = flipped.top;
        insert.leftEnd = flipped.leftEnd;
        insert.rightEnd = flipped.rightEnd;
      }
    }
    if (!first.compatible) {
      throw new Error(
        'Insert and vector ends are incompatible at the first junction: no matching overhang or blunt pair.'
      );
    }
    const vectorRightPiece = vectorPieces[vectorPieces.length - 1];
    const second = CloningOperations.endsPair(insert.rightEnd, vectorRightPiece.leftEnd);
    if (!second.compatible) {
      throw new Error(
        'Insert and vector ends are incompatible at the second junction: no matching overhang or blunt pair.'
      );
    }
    const pieces = [...vectorPieces.slice(0, -1), insert, vectorRightPiece];
    const sequence = pieces.map(piece => piece.top).join('');
    const features = [];
    let dropped = 0;
    for (const feature of ctx.features || []) {
      let placed = false;
      const featureLength = feature.end - feature.start + 1;
      vectorPieces.forEach((piece, index) => {
        if (placed) return;
        const total = ctx.sequence.length;
        const delta = circular
          ? (((feature.start - 1 - piece.start) % total) + total) % total
          : feature.start - 1 - piece.start;
        if (delta < 0 || delta + featureLength > piece.top.length) return;
        features.push({
          ...feature,
          start: pieceOrigin[index] + delta + 1,
          end: pieceOrigin[index] + delta + featureLength,
        });
        placed = true;
      });
      if (!placed) dropped++;
    }
    const insertFeature = ctx.feature
      ? [
          {
            type: ctx.feature.type || 'misc_feature',
            name: ctx.feature.name || 'insert',
            start: vectorPieces[0].top.length + 1,
            end: vectorPieces[0].top.length + insert.top.length,
            strand: reversed ? -ctx.feature.strand : ctx.feature.strand,
          },
        ]
      : [];
    return {
      sequence,
      topology: circular ? 'circular' : 'linear',
      name: 'construct',
      features: [...features, ...insertFeature],
      summary: [
        `${ctx.chromosome || 'record'} cut by ${enzymes.join('/')} → vector piece(s) ${vectorPieces
          .map(piece => piece.top.length.toLocaleString())
          .join(' + ')} bp`,
        `Insert ${insert.top.length.toLocaleString()} bp${reversed ? ' (reverse orientation)' : ''}, ${first.kind} ligation`,
        `Product ${sequence.length.toLocaleString()} bp · ${features.length + insertFeature.length} annotation(s) kept, ${dropped} dropped`,
      ],
      detail: [`Cut positions (top strand): ${events.map(event => event.t).join(', ')}`],
    };
  }

  static ligate(inputs) {
    const topology = inputs.topology === 'circular' ? 'circular' : 'linear';
    const blocks = CloningOperations.parseFragments(
      inputs.fragments,
      topology === 'circular' ? 1 : 2,
      'Ligation fragments'
    );
    const sequence = blocks.map(block => block.seq).join('');
    if (sequence.length < 2) throw new Error('The ligation product is too short.');
    return {
      sequence,
      topology,
      name: 'ligation',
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
      summary: [
        `${label} cloning: insert ${insert.length.toLocaleString()} bp into linear vector ${vector.length.toLocaleString()} bp`,
        `${insertEnd === 'blunt' ? 'Blunt ends join directly' : `Each junction contributes one ${vectorEnd}-${insertEnd} base pair`}`,
        `Circular product ${sequence.length.toLocaleString()} bp`,
      ],
      detail: [],
    };
  }

  static annealOligos(inputs) {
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
      if (overlap >= minAnneal && mismatch <= maxMismatches && (!best || overlap > best.overlap)) {
        best = { overlap, mismatch };
      }
    }
    if (!best) {
      throw new Error(
        `The oligos are not complementary over at least ${minAnneal} nt (max ${maxMismatches} mismatch${maxMismatches === 1 ? '' : 'es'}).`
      );
    }
    const gc = (((a.match(/[GC]/g) || []).length / a.length) * 100).toFixed(1);
    return {
      sequence: a,
      topology: 'linear',
      name: 'annealed-oligos',
      summary: [
        `Duplex ${a.length.toLocaleString()} bp (top strand = oligo 1)`,
        `${best.overlap} nt annealed, ${best.mismatch} mismatch(es)`,
        `Oligo 1 GC ${gc}%`,
      ],
      detail: [],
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
  static normalizeGateway(sequence, label) {
    const core1 = CloningOperations.findCore(sequence, CloningOperations.CORE1, `${label} #1`);
    let seq = sequence;
    if (core1.strand === 'bottom') seq = CloningOperations.reverseComplement(seq);
    const start = seq.indexOf(CloningOperations.CORE1);
    if (start === -1) throw new Error(`${label}: internal core normalization failed.`);
    const rotated = seq.slice(start) + seq.slice(0, start);
    const core2 = CloningOperations.findCore(rotated, CloningOperations.CORE2, `${label} #2`);
    if (core2.strand !== 'bottom') {
      throw new Error(
        `${label}: the second att site is not antiparallel to the first, so this layout is not a supported Gateway cassette.`
      );
    }
    return { sequence: rotated, core2Start: core2.index };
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
        }
      : ctx.sequence
        ? { sequence: ctx.sequence, label: ctx.chromosome || 'current record' }
        : null;
    if (!partner) throw new Error('Paste a donor/destination vector sequence or load it as the current record.');
    const insertText = (inputs.insertSequence || '').trim();
    const insert = insertText
      ? {
          sequence: CloningOperations.cleanSequence(insertText, reaction === 'BP' ? 'attB insert' : 'Entry clone'),
          label: 'pasted sequence',
        }
      : ctx.feature
        ? { sequence: ctx.feature.sequence, label: 'selected feature' }
        : null;
    if (!insert)
      throw new Error('Paste the attB insert / entry clone sequence or select a feature in the current tab.');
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
    const donor = CloningOperations.normalizeGateway(donorSource.sequence, 'Donor vector');
    const d = donor.core2Start;
    const donorSeq = donor.sequence;
    const entry =
      donorSeq.slice(d + 15 + CloningOperations.P2L_ARM) +
      donorSeq.slice(0, 15) +
      insert.slice(a1 + 20, a2 + 5) +
      donorSeq.slice(d, d + 15 + CloningOperations.P2L_ARM);
    const anchors = CloningOperations.anchorProduct(entry, {
      attL1: donorSeq.slice(-10) + CloningOperations.CORE1 + 'AGGCT',
      attL2: 'ACCCA' + CloningOperations.reverseComplement(CloningOperations.CORE2) + donorSeq.slice(d + 15, d + 20),
    });
    const core1At = anchors.attL1 + 10;
    const rcCore2At = anchors.attL2 + 5;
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
    const entry = CloningOperations.normalizeGateway(entrySource.sequence, 'Entry clone');
    const l2 = entry.core2Start;
    const entrySeq = entry.sequence;
    const cargo = entrySeq.slice(15, l2);
    if (!cargo.startsWith('AGGCT') || !cargo.endsWith('ACCCA')) {
      throw new Error(
        'This record does not look like an entry clone: the cargo is not flanked by attL1…attL2 junctions.'
      );
    }
    const destination = CloningOperations.normalizeGateway(destinationSource.sequence, 'Destination vector');
    const v2 = destination.core2Start;
    const destSeq = destination.sequence;
    const expression = destSeq.slice(v2 + 21) + destSeq.slice(0, 15) + cargo + destSeq.slice(v2, v2 + 21);
    const anchors = CloningOperations.anchorProduct(expression, {
      attB1: destSeq.slice(-5) + CloningOperations.CORE1 + 'AGGCT',
      attB2: 'ACCCA' + CloningOperations.reverseComplement(CloningOperations.CORE2) + destSeq.slice(v2 + 15, v2 + 21),
    });
    const core1At = anchors.attB1 + 5;
    const rcCore2At = anchors.attB2 + 5;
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
  static run(topicId, inputs, ctx) {
    switch (topicId) {
      case 'restriction_insertion':
        return CloningOperations.restrictionCloning(inputs, ctx);
      case 'linear_ligation':
        return CloningOperations.ligate(inputs);
      case 'pcr':
        return CloningOperations.pcr(inputs, ctx);
      case 'overlap_pcr':
        return CloningOperations.overlapAssembly(inputs.fragments, {
          minOverlap: Number(inputs.minOverlap) || 15,
          topology: inputs.topology === 'circular' ? 'circular' : 'linear',
        });
      case 'gibson':
      case 'nebuilder':
        return CloningOperations.overlapAssembly(inputs.fragments, {
          minOverlap: Number(inputs.minOverlap) || 20,
          topology: inputs.topology === 'linear' ? 'linear' : 'circular',
        });
      case 'in_fusion':
        return CloningOperations.overlapAssembly(inputs.fragments, {
          minOverlap: Number(inputs.minOverlap) || 15,
          topology: inputs.topology === 'linear' ? 'linear' : 'circular',
        });
      case 'mutagenesis':
        return CloningOperations.mutagenesis(inputs, ctx);
      case 'gateway':
        return CloningOperations.gateway(inputs, ctx);
      case 'ta_gc':
      case 'topo':
        return CloningOperations.overhangInsertion(inputs, ctx);
      case 'anneal':
        return CloningOperations.annealOligos(inputs);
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
      const location = feature.strand === -1 ? `complement(${start}..${end})` : `${start}..${end}`;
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

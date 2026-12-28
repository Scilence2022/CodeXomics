// @ts-check
/**
 * RestrictionDigestService - Core restriction enzyme analysis service
 * Extracted from ChatManager.js with major enhancements:
 * - Offline restriction enzyme catalog via RestrictionEnzymeDatabase
 * - Staggered cut support (5' overhang, 3' overhang, blunt end)
 * - IUPAC ambiguity code matching
 * - Proper fragment calculation accounting for cut offsets
 * - Multi-enzyme digest with overlapping site detection
 * - Fragment end-type characterization
 */
class RestrictionDigestService {
  constructor(app, chatManager) {
    this.app = app;
    this.chatManager = chatManager;
    this._enzymeDb = null;
  }

  get enzymeDb() {
    if (!this._enzymeDb) {
      const DbClass =
        typeof window !== 'undefined' && window.RestrictionEnzymeDatabase
          ? window.RestrictionEnzymeDatabase
          : typeof require !== 'undefined'
            ? require('./RestrictionEnzymeDatabase')
            : null;
      if (DbClass) {
        this._enzymeDb = new DbClass();
      }
    }
    return this._enzymeDb;
  }

  _getCloningStore() {
    if (this.chatManager?.services?.cloning?.store) {
      return this.chatManager.services.cloning.store;
    }
    if (this.app?.cloningArtifactStore) {
      return this.app.cloningArtifactStore;
    }
    const CloningArtifactStore =
      typeof window !== 'undefined' && window.CloningArtifactStore
        ? window.CloningArtifactStore
        : typeof require !== 'undefined'
          ? require('../../cloning/CloningArtifactStore')
          : null;
    if (CloningArtifactStore) {
      const store = new CloningArtifactStore({ sidecarManager: this.app?.sidecarManager || null });
      if (this.app) this.app.cloningArtifactStore = store;
      return store;
    }
    return null;
  }

  async _resolveExternalSequenceRecord(params, toolName) {
    const filePath = params?.filePath || params?.templateFilePath;
    const constructId = params?.constructId;
    if ((!filePath || !String(filePath).trim()) && !constructId) {
      return null;
    }
    const store = this._getCloningStore();
    if (!store || typeof store.resolveSequenceRefAsync !== 'function') {
      throw new Error('Sequence file/construct resolver is unavailable');
    }
    const ref =
      typeof filePath === 'string' && filePath.trim()
        ? { filePath: filePath.trim() }
        : { constructId: String(constructId).trim() };
    return await store.resolveSequenceRefAsync(ref, this.app, { toolName });
  }

  async findRestrictionSites(params) {
    const { enzyme, chromosome, start, end, sequence } = params;

    let seq = sequence;
    let chr = chromosome;
    let regionStart = start;
    let regionEnd = end;

    const externalRecord =
      sequence === undefined || sequence === null
        ? await this._resolveExternalSequenceRecord(params, 'find_restriction_sites')
        : null;

    const hasExplicitCoords = !!(
      chromosome &&
      chromosome !== 'direct_sequence' &&
      (start !== undefined || end !== undefined)
    );
    const useCoords = !externalRecord && (hasExplicitCoords || sequence === undefined || sequence === null);

    if (externalRecord) {
      const fullSeq = String(externalRecord.sequence || '').toUpperCase();
      chr = chromosome || externalRecord.name || 'file_sequence';
      regionStart = Math.max(0, Math.min(fullSeq.length, start ?? 0));
      regionEnd = Math.max(regionStart, Math.min(fullSeq.length, end ?? fullSeq.length));
      seq = fullSeq.slice(regionStart, regionEnd);
      if (!seq || seq.length === 0) {
        throw new Error(`No sequence available for ${chr}:${regionStart}-${regionEnd}`);
      }
    } else if (useCoords) {
      chr = chromosome || this.app.currentChromosome;
      if (!chr) {
        throw new Error('No chromosome specified and none currently selected');
      }

      const loadedSeq = this.app.currentSequence?.[chr];
      if (!loadedSeq && typeof this.app.getSequenceForRegion !== 'function') {
        const cached = this._getCloningStore()?.findCachedParsedFileByName?.(chr);
        if (cached?.sequence) {
          regionStart = Math.max(0, Math.min(cached.sequence.length, start ?? 0));
          regionEnd = Math.max(regionStart, Math.min(cached.sequence.length, end ?? cached.sequence.length));
          seq = cached.sequence.slice(regionStart, regionEnd);
        }
      }

      if (!seq) {
        regionStart = start ?? this.app.currentPosition?.start ?? 0;
        regionEnd = end ?? this.app.currentPosition?.end ?? loadedSeq?.length ?? 0;
        try {
          seq = await this.app.getSequenceForRegion(chr, regionStart, regionEnd);
        } catch {
          seq = '';
        }
        if (!seq || seq.length === 0) {
          const cached = this._getCloningStore()?.findCachedParsedFileByName?.(chr);
          if (cached?.sequence) {
            regionStart = Math.max(0, Math.min(cached.sequence.length, start ?? 0));
            regionEnd = Math.max(regionStart, Math.min(cached.sequence.length, end ?? cached.sequence.length));
            seq = cached.sequence.slice(regionStart, regionEnd);
          }
        }
      }

      if (!seq || seq.length === 0) {
        throw new Error(`No sequence available for ${chr}:${regionStart}-${regionEnd}`);
      }
    } else {
      seq = seq.replace(/\s/g, '').toUpperCase();
      if (!chr) {
        chr = 'direct_sequence';
      }
      if (regionStart === undefined || regionStart === null) {
        regionStart = 0;
      }
      if (!regionEnd) {
        regionEnd = regionStart + seq.length;
      }
    }

    const enzymeData = this._resolveEnzyme(enzyme);
    if (enzymeData.nicking) {
      throw new Error(
        `${enzymeData.name} is a catalog-only nicking enzyme. This analysis requires double-strand cuts.`
      );
    }
    const sites = this._findSitesInSequence(seq, enzymeData, regionStart);

    return {
      enzyme: enzymeData.name,
      recognitionSite: enzymeData.recognition,
      recognitionLength: enzymeData.recognitionLength,
      overhangType: enzymeData.overhangType,
      overhangLength: enzymeData.overhangLength,
      topCut: enzymeData.topCut,
      bottomCut: enzymeData.bottomCut,
      chromosome: chr,
      searchRegion: { start: regionStart, end: regionEnd },
      searchRegionStr: `${regionStart}-${regionEnd}`,
      sitesFound: sites.length,
      sites,
    };
  }

  async virtualDigest(params) {
    const { enzymes, chromosome, start, end, sequence, topology: requestedTopology } = params;

    let seq = sequence;
    let chr = chromosome;
    let regionStart = start ?? 0;
    let regionEnd = end;

    const externalRecord =
      sequence === undefined || sequence === null
        ? await this._resolveExternalSequenceRecord(params, 'virtual_digest')
        : null;

    const hasExplicitCoords = !!(
      chromosome &&
      chromosome !== 'direct_sequence' &&
      (start !== undefined || end !== undefined)
    );
    const useCoords = !externalRecord && (hasExplicitCoords || sequence === undefined || sequence === null);
    let fullRecordLength = 0;
    let resolvedRecordTopology = null;

    if (externalRecord) {
      const fullSeq = String(externalRecord.sequence || '').toUpperCase();
      chr = chromosome || externalRecord.name || 'file_sequence';
      fullRecordLength = fullSeq.length;
      regionStart = Math.max(0, Math.min(fullRecordLength, start ?? 0));
      regionEnd = Math.max(regionStart, Math.min(fullRecordLength, end || fullRecordLength));
      seq = fullSeq.slice(regionStart, regionEnd);
      resolvedRecordTopology = externalRecord.topology || null;
    } else if (useCoords) {
      chr = chromosome || this.app.currentChromosome;
      if (!chr) {
        throw new Error('No chromosome specified and none currently selected');
      }
      fullRecordLength = this.app.currentSequence?.[chr]?.length || 0;
      regionEnd = end || fullRecordLength || 0;
      try {
        seq = typeof this.app.getSequenceForRegion === 'function'
          ? await this.app.getSequenceForRegion(chr, regionStart, regionEnd)
          : '';
      } catch {
        seq = '';
      }
      if (!seq) {
        const cached = this._getCloningStore()?.findCachedParsedFileByName?.(chr);
        if (cached?.sequence) {
          fullRecordLength = cached.sequence.length;
          regionStart = Math.max(0, Math.min(fullRecordLength, start ?? 0));
          regionEnd = Math.max(regionStart, Math.min(fullRecordLength, end || fullRecordLength));
          seq = cached.sequence.slice(regionStart, regionEnd);
          resolvedRecordTopology = cached.topology || null;
        }
      }
    } else {
      seq = seq.replace(/\s/g, '').toUpperCase();
      if (!chr) {
        chr = 'direct_sequence';
      }
      if (!regionEnd) {
        regionEnd = regionStart + seq.length;
      }
      fullRecordLength = seq.length;
    }

    const sequenceLength = regionEnd - regionStart;

    if (sequenceLength <= 0 || !seq) {
      throw new Error(`Invalid region: ${chr}:${regionStart}-${regionEnd}`);
    }

    // Resolve topology: explicit 'circular'/'linear', or auto-detect from loaded circular plasmid
    // or file/construct metadata when digesting the full record.
    const isFullRecord = regionStart === 0 && regionEnd === fullRecordLength;
    const recordCircular =
      resolvedRecordTopology === 'circular' || this.app?.sourceFeatures?.[chr]?.topology === 'circular';
    const topology =
      requestedTopology === 'circular' || requestedTopology === 'linear'
        ? requestedTopology
        : (externalRecord || useCoords) && isFullRecord && recordCircular
          ? 'circular'
          : 'linear';
    const circular = topology === 'circular';

    const allCutEvents = [];
    const enzymeDetails = {};

    for (const enzymeName of enzymes) {
      const enzymeData = this._resolveEnzyme(enzymeName);
      if (enzymeData.nicking) {
        throw new Error(
          `${enzymeData.name} is a catalog-only nicking enzyme. This analysis requires double-strand cuts.`
        );
      }
      enzymeDetails[enzymeName] = enzymeData;

      const sites = this._findSitesInSequence(seq, enzymeData, regionStart, { circular });

      for (const site of sites) {
        if (
          !circular &&
          (site.topStrandCut < regionStart ||
            site.bottomStrandCut < regionStart ||
            site.topStrandCut > regionEnd ||
            site.bottomStrandCut > regionEnd)
        ) {
          continue;
        }
        allCutEvents.push({
          position: site.position,
          topStrandCut: site.topStrandCut,
          bottomStrandCut: site.bottomStrandCut,
          overhangSigned: site.overhangSigned ?? site.bottomStrandCut - site.topStrandCut,
          enzyme: enzymeName,
          strand: site.strand,
          recognitionSite: site.site,
          overhangType: enzymeData.overhangType,
          overhangLength: enzymeData.overhangLength,
          spansOrigin: Boolean(site.spansOrigin),
        });
      }
    }

    allCutEvents.sort((a, b) => a.topStrandCut - b.topStrandCut || a.bottomStrandCut - b.bottomStrandCut);

    const deduplicatedCuts = this._deduplicateCutSites(allCutEvents);

    const fragments = this._calculateFragments(deduplicatedCuts, regionStart, regionEnd, {
      circular,
      sequence: seq,
    });

    const stats = this._calculateDigestStats(fragments, sequenceLength);

    return {
      enzymes,
      topology,
      enzymeDetails: Object.fromEntries(
        Object.entries(enzymeDetails).map(([name, data]) => [
          name,
          {
            recognition: data.recognition,
            overhangType: data.overhangType,
            overhangLength: data.overhangLength,
          },
        ])
      ),
      chromosome: chr,
      region: { start: regionStart, end: regionEnd },
      totalSites: deduplicatedCuts.length,
      totalFragments: fragments.length,
      averageFragmentSize: stats.average,
      medianFragmentSize: stats.median,
      largestFragment: stats.max,
      smallestFragment: stats.min,
      sizeRange: `${stats.min.toLocaleString()} - ${stats.max.toLocaleString()} bp`,
      // Keep sizes together so callers can pass the full list to a gel
      // without transcribing lengths from individual fragment records.
      fragmentSizesBp: fragments.map(fragment => fragment.length),
      fragmentDetails: fragments,
      digestMap: this._generateDigestMap(fragments, deduplicatedCuts),
    };
  }

  listEnzymes(params = {}) {
    if (!this.enzymeDb) {
      return { enzymes: [], total: 0, error: 'Enzyme database not available' };
    }

    const { query, minRecognitionLength, maxRecognitionLength, overhangType, commercialOnly = true } = params;

    let results = query ? this.enzymeDb.search(query) : this.enzymeDb.getAll();
    if (commercialOnly) {
      results = results.filter(enzyme => enzyme.commercial);
    }

    if (minRecognitionLength) {
      results = results.filter(e => e.recognitionLength >= minRecognitionLength);
    }
    if (maxRecognitionLength) {
      results = results.filter(e => e.recognitionLength <= maxRecognitionLength);
    }
    if (overhangType) {
      results = results.filter(e => e.overhangType === overhangType);
    }

    return {
      enzymes: results.map(e => ({
        name: e.name,
        recognition: e.recognition,
        recognitionLength: e.recognitionLength,
        overhangType: e.overhangType,
        overhangLength: e.overhangLength,
        topCut: e.topCut,
        bottomCut: e.bottomCut,
        commercial: e.commercial,
        suppliers: e.suppliers,
        rebaseId: e.rebaseId,
        nicking: e.nicking,
        aliases: e.aliases,
        isoschizomers: e.isoschizomers,
      })),
      total: results.length,
    };
  }

  _resolveEnzyme(name) {
    if (this.enzymeDb) {
      const enzyme = this.enzymeDb.get(name);
      if (enzyme) return enzyme;
    }

    const fallback = {
      EcoRI: 'GAATTC',
      BamHI: 'GGATCC',
      HindIII: 'AAGCTT',
      XhoI: 'CTCGAG',
      SalI: 'GTCGAC',
      SpeI: 'ACTAGT',
      NotI: 'GCGGCCGC',
      KpnI: 'GGTACC',
      SacI: 'GAGCTC',
      PstI: 'CTGCAG',
    };

    const recognition = fallback[name];
    if (!recognition) {
      throw new Error(`Unknown restriction enzyme: ${name}. Use list_restriction_enzymes to browse the catalog.`);
    }

    return {
      name,
      recognition,
      recognitionLength: recognition.length,
      topCut: 1,
      bottomCut: recognition.length - 1,
      isPalindromic: true,
      overhangType: "5'_overhang",
      overhangLength: recognition.length - 2,
      commercial: true,
      isoschizomers: [],
    };
  }

  _findSitesInSequence(sequence, enzymeData, offset, { circular = false } = {}) {
    const sites = [];
    const { recognition, topCut, bottomCut } = enzymeData;
    const sequenceUpper = sequence.toUpperCase();
    const n = sequenceUpper.length;
    const recLen = recognition.length;
    const searchSeq = circular && n >= recLen ? sequenceUpper + sequenceUpper.slice(0, recLen - 1) : sequenceUpper;
    const database = this.enzymeDb;
    const reverse = database?.reverseComplementIUPAC(recognition) ?? this._reverseComplement(recognition);
    const mod = v => ((v % n) + n) % n;

    const collectSites = (motif, strand, topOffset, bottomOffset) => {
      const append = (index, site) => {
        if (index >= n) return;
        const position = offset + index;
        const rawTop = index + topOffset;
        const rawBottom = index + bottomOffset;
        const entry = {
          position,
          site,
          strand,
          topStrandCut: circular ? offset + mod(rawTop) : offset + rawTop,
          bottomStrandCut: circular ? offset + mod(rawBottom) : offset + rawBottom,
        };
        if (circular) {
          entry.overhangSigned = rawBottom - rawTop;
          entry.spansOrigin = index + recLen > n;
        }
        sites.push(entry);
      };
      if (database && /[^ACGT]/.test(motif)) {
        const regex = database.getIUPACRegex(motif);
        let match;
        while ((match = regex.exec(searchSeq)) !== null) {
          append(match.index, match[0]);
          regex.lastIndex = match.index + 1;
        }
        return;
      }
      for (let index = searchSeq.indexOf(motif); index !== -1; index = searchSeq.indexOf(motif, index + 1)) {
        append(index, motif);
      }
    };

    collectSites(recognition, '+', topCut, bottomCut);
    if (reverse !== recognition) {
      collectSites(reverse, '-', recognition.length - bottomCut, recognition.length - topCut);
    }
    return sites.sort((a, b) => a.position - b.position);
  }

  _reverseComplement(seq) {
    const complement = { A: 'T', T: 'A', G: 'C', C: 'G' };
    return seq
      .split('')
      .reverse()
      .map(b => complement[b] || b)
      .join('');
  }

  _deduplicateCutSites(cutEvents) {
    if (cutEvents.length <= 1) return cutEvents;

    const deduped = [cutEvents[0]];
    for (let i = 1; i < cutEvents.length; i++) {
      const curr = cutEvents[i];
      const prev = deduped[deduped.length - 1];
      if (Math.abs(curr.topStrandCut - prev.topStrandCut) < 2) {
        if (!prev.enzymes) {
          prev.enzymes = [prev.enzyme];
          prev.isOverlapping = true;
        }
        prev.enzymes.push(curr.enzyme);
      } else {
        deduped.push(curr);
      }
    }
    return deduped;
  }

  _extractOverhangSeq(sequence, regionStart, cut, side, circular = false) {
    if (!sequence || !cut) return '';
    const diff = Number.isFinite(cut.overhangSigned) ? cut.overhangSigned : cut.bottomStrandCut - cut.topStrandCut;
    if (diff === 0) return '';
    const absLen = Math.abs(diff);
    const n = sequence.length;
    const relTop = cut.topStrandCut - regionStart;
    const sliceSeq = (s, e) => {
      if (!circular) return sequence.slice(Math.max(0, s), Math.min(n, e));
      let out = '';
      let pos = ((s % n) + n) % n;
      let rem = e - s;
      while (rem > 0) {
        const take = Math.min(rem, n - pos);
        out += sequence.slice(pos, pos + take);
        rem -= take;
        pos = 0;
      }
      return out;
    };
    const bases = diff > 0 ? sliceSeq(relTop, relTop + absLen) : sliceSeq(relTop - absLen, relTop);
    if (side === 'left') {
      return diff > 0 ? bases : this._reverseComplement(bases);
    }
    return diff > 0 ? this._reverseComplement(bases) : bases;
  }

  _calculateFragments(cutEvents, regionStart, regionEnd, { circular = false, sequence = '' } = {}) {
    const seqLen = regionEnd - regionStart;
    const fragments = [];

    if (circular) {
      if (cutEvents.length === 0) {
        return [
          {
            index: 1,
            start: regionStart,
            end: regionEnd,
            length: seqLen,
            circular: true,
            wrapsOrigin: false,
            leftEndType: 'circular',
            rightEndType: 'circular',
            leftOverhangSeq: '',
            rightOverhangSeq: '',
            rightOverhangLength: 0,
            cutByLeft: 'uncut',
            cutByRight: 'uncut',
          },
        ];
      }
      for (let i = 0; i < cutEvents.length; i++) {
        const leftCut = cutEvents[i];
        const rightCut = cutEvents[(i + 1) % cutEvents.length];
        const singleCut = cutEvents.length === 1;
        const wrapsOrigin = singleCut || rightCut.topStrandCut <= leftCut.topStrandCut;
        const length = singleCut
          ? seqLen
          : wrapsOrigin
            ? regionEnd - leftCut.topStrandCut + (rightCut.topStrandCut - regionStart)
            : rightCut.topStrandCut - leftCut.topStrandCut;
        if (length <= 0) continue;
        fragments.push({
          index: fragments.length + 1,
          start: leftCut.topStrandCut,
          end: rightCut.topStrandCut,
          length,
          circular: false,
          wrapsOrigin,
          leftEndType: leftCut.overhangType,
          rightEndType: rightCut.overhangType,
          leftOverhangLength: leftCut.overhangLength,
          rightOverhangLength: rightCut.overhangLength,
          leftOverhangSeq: this._extractOverhangSeq(sequence, regionStart, leftCut, 'left', true),
          rightOverhangSeq: this._extractOverhangSeq(sequence, regionStart, rightCut, 'right', true),
          cutByLeft: leftCut.enzymes || leftCut.enzyme,
          cutByRight: rightCut.enzymes || rightCut.enzyme,
        });
      }
      return fragments;
    }

    // Linear DNA: partition strictly along topStrandCut so fragment lengths sum exactly to sequenceLength.
    let lastEnd = regionStart;
    let lastCut = null;

    for (const cut of cutEvents) {
      const cutPos = cut.topStrandCut;
      if (cutPos > lastEnd) {
        fragments.push({
          index: fragments.length + 1,
          start: lastEnd,
          end: cutPos,
          length: cutPos - lastEnd,
          circular: false,
          wrapsOrigin: false,
          leftEndType: lastCut ? lastCut.overhangType : 'origin',
          rightEndType: cut.overhangType,
          leftOverhangLength: lastCut ? lastCut.overhangLength : 0,
          rightOverhangLength: cut.overhangLength,
          leftOverhangSeq: lastCut ? this._extractOverhangSeq(sequence, regionStart, lastCut, 'left', false) : '',
          rightOverhangSeq: this._extractOverhangSeq(sequence, regionStart, cut, 'right', false),
          cutByLeft: lastCut ? lastCut.enzymes || lastCut.enzyme : 'origin',
          cutByRight: cut.enzymes || cut.enzyme,
        });
      }
      lastEnd = cutPos;
      lastCut = cut;
    }

    if (lastEnd < regionEnd) {
      fragments.push({
        index: fragments.length + 1,
        start: lastEnd,
        end: regionEnd,
        length: regionEnd - lastEnd,
        circular: false,
        wrapsOrigin: false,
        leftEndType: lastCut ? lastCut.overhangType : 'origin',
        rightEndType: 'terminal',
        leftOverhangLength: lastCut ? lastCut.overhangLength : 0,
        rightOverhangLength: 0,
        leftOverhangSeq: lastCut ? this._extractOverhangSeq(sequence, regionStart, lastCut, 'left', false) : '',
        rightOverhangSeq: '',
        cutByLeft: lastCut ? lastCut.enzymes || lastCut.enzyme : 'origin',
        cutByRight: 'terminal',
      });
    }

    return fragments;
  }

  _calculateDigestStats(fragments, totalLength) {
    if (fragments.length === 0) {
      return { average: 0, median: 0, min: 0, max: 0 };
    }

    const sizes = fragments.map(f => f.length).sort((a, b) => a - b);
    const sum = sizes.reduce((a, b) => a + b, 0);
    const mid = Math.floor(sizes.length / 2);
    const median = sizes.length % 2 !== 0 ? sizes[mid] : Math.round((sizes[mid - 1] + sizes[mid]) / 2);

    return {
      average: Math.round(sum / sizes.length),
      median,
      min: sizes[0],
      max: sizes[sizes.length - 1],
    };
  }

  _generateDigestMap(fragments, cutEvents) {
    const lanes = [];
    for (const cut of cutEvents) {
      const enzymeName = cut.enzymes ? cut.enzymes.join('+') : cut.enzyme;
      if (!lanes.find(l => l.enzyme === enzymeName)) {
        lanes.push({ enzyme: enzymeName, position: cut.position });
      }
    }

    return {
      totalFragments: fragments.length,
      cutPositions: cutEvents.map(c => ({
        position: c.position,
        enzyme: c.enzymes ? c.enzymes.join('+') : c.enzyme,
        overhangType: c.overhangType,
      })),
      fragmentDistribution: fragments.map(f => ({
        index: f.index,
        length: f.length,
        start: f.start,
        end: f.end,
      })),
    };
  }
}

if (typeof window !== 'undefined') {
  window.RestrictionDigestService = RestrictionDigestService;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = RestrictionDigestService;
}

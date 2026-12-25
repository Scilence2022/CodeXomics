'use strict';

/**
 * CloningArtifactStore - Persistent construct & provenance registry for
 * autonomous molecular cloning workflows.
 *
 * Assigns each simulated or designed construct a stable `constructId` and
 * SHA-256 content hash, records parent-child reaction provenance (DAG),
 * resolves multi-tab / multi-record SequenceRefs without copying large DNA
 * strings through LLM context, and supports loading verified constructs
 * directly into CodeXomics genome/plasmid views.
 */
class CloningArtifactStore {
  constructor(options = {}) {
    this.maxArtifacts = Number.isInteger(options.maxArtifacts) ? options.maxArtifacts : 100;
    this.sidecarManager = options.sidecarManager || null;
    this.storageKey = 'cloningConstructs';
    this.artifacts = new Map();
    this._serial = 0;
  }

  /** Compute a 64-hex SHA-256 digest synchronously in Node or browser environments. */
  static sha256(text) {
    const str = String(text || '');
    if (typeof require === 'function') {
      try {
        const crypto = require('crypto');
        return crypto.createHash('sha256').update(str, 'utf8').digest('hex');
      } catch {
        // fall through to pure-JS implementation
      }
    }
    return CloningArtifactStore._pureSha256(str);
  }

  static _pureSha256(ascii) {
    const rightRotate = (value, amount) => (value >>> amount) | (value << (32 - amount));
    const mathPow = Math.pow;
    const maxWord = mathPow(2, 32);
    let result = '';
    const words = [];
    const asciiBitLength = ascii.length * 8;
    const hash = [];
    const k = [];
    let primeCounter = 0;
    const isComposite = {};
    for (let candidate = 2; primeCounter < 64; candidate++) {
      if (!isComposite[candidate]) {
        for (let i = 0; i < 313; i += candidate) isComposite[i] = candidate;
        hash[primeCounter] = (mathPow(candidate, 0.5) * maxWord) | 0;
        k[primeCounter++] = (mathPow(candidate, 1 / 3) * maxWord) | 0;
      }
    }
    let msg = ascii + '\x80';
    while ((msg.length % 64) - 56) msg += '\x00';
    for (let i = 0; i < msg.length; i++) {
      const j = msg.charCodeAt(i);
      words[i >> 2] |= j << (((3 - i) % 4) * 8);
    }
    words[words.length] = (asciiBitLength / maxWord) | 0;
    words[words.length] = asciiBitLength;
    for (let j = 0; j < words.length; ) {
      const w = words.slice(j, (j += 16));
      const oldHash = hash.slice(0);
      for (let i = 0; i < 64; i++) {
        const w15 = w[i - 15];
        const w2 = w[i - 2];
        const a = hash[0];
        const e = hash[4];
        const temp1 =
          hash[7] +
          (rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25)) +
          ((e & hash[5]) ^ (~e & hash[6])) +
          k[i] +
          (w[i] =
            i < 16
              ? w[i]
              : (w[i - 16] +
                  (rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3)) +
                  w[i - 7] +
                  (rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10))) |
                0);
        const temp2 =
          (rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22)) +
          ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
        hash.unshift((temp1 + temp2) | 0);
        hash[4] = (hash[4] + temp1) | 0;
        hash.pop();
      }
      for (let i = 0; i < 8; i++) hash[i] = (hash[i] + oldHash[i]) | 0;
    }
    for (let i = 0; i < 8; i++) {
      for (let j = 3; j + 1; j--) {
        const b = (hash[i] >> (j * 8)) & 255;
        result += (b < 16 ? '0' : '') + b.toString(16);
      }
    }
    return result;
  }

  _nextId() {
    this._serial += 1;
    const rand = Math.random().toString(36).slice(2, 7);
    return `cst_${Date.now().toString(36)}_${this._serial}_${rand}`;
  }

  /**
   * Save a construct artifact and return its metadata + full record.
   */
  save(payload) {
    const sequence = String(payload?.sequence || '')
      .toUpperCase()
      .replace(/[^ACGTN]/g, '');
    if (!sequence) {
      throw new Error('Cannot save construct artifact without a valid DNA sequence.');
    }
    const constructId = payload.constructId || this._nextId();
    const topology = payload.topology === 'circular' ? 'circular' : 'linear';
    const sha256 = CloningArtifactStore.sha256(`${topology}:${sequence}`);
    const record = {
      constructId,
      name: String(payload.name || 'construct').trim() || 'construct',
      sequence,
      length: sequence.length,
      topology,
      sha256,
      operation: payload.operation || 'custom',
      features: Array.isArray(payload.features) ? payload.features.map(f => ({ ...f })) : [],
      primers: Array.isArray(payload.primers) ? payload.primers.map(p => ({ ...p })) : [],
      parentIds: Array.isArray(payload.parentIds) ? payload.parentIds.filter(Boolean) : [],
      summary: Array.isArray(payload.summary) ? payload.summary.slice() : [],
      detail: Array.isArray(payload.detail) ? payload.detail.slice() : [],
      warnings: Array.isArray(payload.warnings) ? payload.warnings.slice() : [],
      metadata: payload.metadata && typeof payload.metadata === 'object' ? { ...payload.metadata } : {},
      verificationReport: payload.verificationReport || null,
      iterations: Array.isArray(payload.iterations) ? payload.iterations.slice() : [],
      createdAt: payload.createdAt || new Date().toISOString(),
    };

    this.artifacts.set(constructId, record);
    if (this.artifacts.size > this.maxArtifacts) {
      const oldestKey = this.artifacts.keys().next().value;
      this.artifacts.delete(oldestKey);
    }
    this._persistSidecarAsync();
    return record;
  }

  async persistToSidecar(filePath = null) {
    if (!this.sidecarManager || typeof this.sidecarManager.set !== 'function') return false;
    const targetPath = filePath || this.currentFilePath;
    if (!targetPath) return false;
    const serialized = [...this.artifacts.values()];
    await this.sidecarManager.set(targetPath, this.storageKey, serialized);
    return true;
  }

  async loadFromSidecar(filePath) {
    if (!this.sidecarManager || typeof this.sidecarManager.get !== 'function' || !filePath) return 0;
    this.currentFilePath = filePath;
    const stored = (await this.sidecarManager.get(filePath, this.storageKey)) || [];
    if (!Array.isArray(stored)) return 0;
    let loaded = 0;
    for (const item of stored) {
      if (item?.constructId && item?.sequence) {
        this.artifacts.set(item.constructId, item);
        loaded++;
      }
    }
    return loaded;
  }

  _persistSidecarAsync() {
    if (this.sidecarManager && this.currentFilePath) {
      this.persistToSidecar(this.currentFilePath).catch(() => {});
    }
  }

  get(constructId) {
    return this.artifacts.get(constructId) || null;
  }

  updateVerification(constructId, verificationReport) {
    const record = this.artifacts.get(constructId);
    if (!record) return null;
    record.verificationReport = verificationReport;
    return record;
  }

  list({ limit = 25, operation } = {}) {
    const items = [...this.artifacts.values()]
      .reverse()
      .filter(item => !operation || item.operation === operation)
      .slice(0, Math.max(1, Math.min(100, limit)))
      .map(item => this.summarize(item));
    return {
      total: this.artifacts.size,
      constructs: items,
    };
  }

  summarize(record) {
    if (!record) return null;
    return {
      constructId: record.constructId,
      name: record.name,
      length: record.length,
      topology: record.topology,
      sha256: record.sha256,
      operation: record.operation,
      featureCount: record.features.length,
      primerCount: record.primers.length,
      parentIds: record.parentIds,
      verificationStatus: record.verificationReport?.status || 'unverified',
      warningCount: record.warnings.length,
      summary: record.summary,
      createdAt: record.createdAt,
    };
  }

  /**
   * Resolve a flexible SequenceRef into { sequence, topology, name, features, sourceType, sourceId }.
   * Supports:
   *   1) constructId (from CloningArtifactStore)
   *   2) chromosome / geneName / start-end (from loaded genome browser state)
   *   3) direct sequence string
   */
  resolveSequenceRef(ref, app = null) {
    if (!ref) {
      return this._resolveActiveBrowserRecord(app);
    }
    if (typeof ref === 'string') {
      const trimmed = ref.trim();
      const fromArtifact = this.get(trimmed);
      if (fromArtifact) {
        return {
          sequence: fromArtifact.sequence,
          topology: fromArtifact.topology,
          name: fromArtifact.name,
          features: fromArtifact.features.map(f => ({ ...f })),
          sourceType: 'artifact',
          sourceId: fromArtifact.constructId,
        };
      }
      if (app?.currentSequence?.[trimmed]) {
        return this._resolveChromosomeRecord(app, trimmed);
      }
      if (/^[ACGTNacgtn\s>]+$/.test(trimmed) && trimmed.replace(/[^ACGTNacgtn]/g, '').length >= 12) {
        const seq = trimmed
          .toUpperCase()
          .replace(/>[^\n]*\n?/g, ' ')
          .replace(/[^ACGTN]/g, '');
        return {
          sequence: seq,
          topology: 'linear',
          name: 'direct_sequence',
          features: [],
          sourceType: 'sequence',
          sourceId: null,
        };
      }
      throw new Error(`Could not resolve sequence reference "${trimmed}" as a constructId, chromosome, or DNA sequence.`);
    }

    if (ref.constructId) {
      const artifact = this.get(ref.constructId);
      if (!artifact) {
        throw new Error(`Unknown constructId "${ref.constructId}". Use list_cloning_constructs to inspect available constructs.`);
      }
      return {
        sequence: artifact.sequence,
        topology: ref.topology || artifact.topology,
        name: ref.name || artifact.name,
        features: artifact.features.map(f => ({ ...f })),
        sourceType: 'artifact',
        sourceId: artifact.constructId,
      };
    }

    if (ref.sequence) {
      const seq = String(ref.sequence)
        .toUpperCase()
        .replace(/>[^\n]*\n?/g, ' ')
        .replace(/[^ACGTN]/g, '');
      if (!seq) throw new Error('Provided sequence is empty.');
      return {
        sequence: seq,
        topology: ref.topology === 'circular' ? 'circular' : 'linear',
        name: ref.name || 'direct_sequence',
        features: Array.isArray(ref.features) ? ref.features.map(f => ({ ...f })) : [],
        sourceType: 'sequence',
        sourceId: null,
      };
    }

    if (ref.geneName || ref.featureName) {
      return this._resolveGeneFeature(app, ref.geneName || ref.featureName, ref.chromosome, {
        upstreamBp: Number(ref.upstreamBp) || 0,
        downstreamBp: Number(ref.downstreamBp) || 0,
      });
    }

    if (ref.chromosome) {
      return this._resolveChromosomeRecord(app, ref.chromosome, ref.start, ref.end);
    }

    return this._resolveActiveBrowserRecord(app);
  }

  _resolveActiveBrowserRecord(app) {
    const chr = app?.currentChromosome;
    if (!chr || !app?.currentSequence?.[chr]) {
      throw new Error('No sequence reference provided and no genome record is currently loaded.');
    }
    return this._resolveChromosomeRecord(app, chr);
  }

  _resolveChromosomeRecord(app, chromosome, start = undefined, end = undefined) {
    const fullSeq = app?.currentSequence?.[chromosome];
    if (typeof fullSeq !== 'string' || !fullSeq.length) {
      throw new Error(`Chromosome/record "${chromosome}" is not loaded in this window.`);
    }
    const allFeatures = app?.currentAnnotations?.[chromosome] || [];
    const topology = app?.sourceFeatures?.[chromosome]?.topology === 'circular' ? 'circular' : 'linear';

    if (start !== undefined || end !== undefined) {
      const s = Math.max(1, Number.isFinite(Number(start)) ? Math.floor(Number(start)) : 1);
      const e = Math.min(fullSeq.length, Number.isFinite(Number(end)) ? Math.floor(Number(end)) : fullSeq.length);
      if (e < s) throw new Error(`Invalid coordinate interval ${chromosome}:${s}-${e}`);
      const subSeq = fullSeq.slice(s - 1, e).toUpperCase();
      const mappedFeatures = allFeatures
        .filter(f => Number(f.start) >= s && Number(f.end) <= e)
        .map(f => ({ ...f, start: Number(f.start) - s + 1, end: Number(f.end) - s + 1 }));
      return {
        sequence: subSeq,
        topology: 'linear',
        name: `${chromosome}_${s}_${e}`,
        chromosome,
        genomicStart: s,
        genomicEnd: e,
        features: mappedFeatures,
        sourceType: 'region',
        sourceId: `${chromosome}:${s}-${e}`,
      };
    }

    return {
      sequence: fullSeq.toUpperCase(),
      topology,
      name: chromosome,
      chromosome,
      genomicStart: 1,
      genomicEnd: fullSeq.length,
      features: allFeatures.map(f => ({ ...f })),
      sourceType: 'record',
      sourceId: chromosome,
    };
  }

  _resolveGeneFeature(app, geneName, preferredChromosome = null, { upstreamBp = 0, downstreamBp = 0 } = {}) {
    const query = String(geneName || '').trim().toLowerCase();
    const annotations = app?.currentAnnotations || {};
    const chromosomes = preferredChromosome ? [preferredChromosome] : Object.keys(annotations);

    let found = null;
    let foundChr = null;
    for (const chr of chromosomes) {
      const list = annotations[chr] || [];
      for (const feat of list) {
        const q = feat?.qualifiers || {};
        const names = [feat.name, q.gene, q.locus_tag, q.label, q.product]
          .filter(Boolean)
          .map(v => String(v).trim().toLowerCase());
        if (names.includes(query)) {
          found = feat;
          foundChr = chr;
          if (String(feat.type || '').toUpperCase() === 'CDS') break;
        }
      }
      if (found && String(found.type || '').toUpperCase() === 'CDS') break;
    }

    if (!found || !foundChr) {
      throw new Error(`Could not locate gene/feature "${geneName}" in the loaded genome annotations.`);
    }
    const fullSeq = app?.currentSequence?.[foundChr];
    if (!fullSeq) throw new Error(`Sequence for chromosome "${foundChr}" is unavailable.`);

    const isReverse = found.strand === -1 || found.strand === '-';
    const fStart = Math.max(1, Number(found.start));
    const fEnd = Math.min(fullSeq.length, Number(found.end));
    const regionStart = Math.max(1, isReverse ? fStart - downstreamBp : fStart - upstreamBp);
    const regionEnd = Math.min(fullSeq.length, isReverse ? fEnd + upstreamBp : fEnd + downstreamBp);

    let seq = fullSeq.slice(regionStart - 1, regionEnd).toUpperCase();
    const Cloning =
      typeof window !== 'undefined' && window.CloningOperations
        ? window.CloningOperations
        : typeof require === 'function'
          ? require('../CloningOperations')
          : null;
    if (isReverse && Cloning) {
      seq = Cloning.reverseComplement(seq);
    }

    const cdsStartInSeq = isReverse ? regionEnd - fEnd + 1 : fStart - regionStart + 1;
    const cdsEndInSeq = cdsStartInSeq + (fEnd - fStart);

    return {
      sequence: seq,
      topology: 'linear',
      name: found.name || found.qualifiers?.gene || found.qualifiers?.locus_tag || geneName,
      chromosome: foundChr,
      genomicStart: regionStart,
      genomicEnd: regionEnd,
      geneStrand: isReverse ? '-' : '+',
      features: [
        {
          type: found.type || 'CDS',
          name: found.name || found.qualifiers?.gene || found.qualifiers?.locus_tag || geneName,
          start: cdsStartInSeq,
          end: cdsEndInSeq,
          strand: 1,
          qualifiers: found.qualifiers ? { ...found.qualifiers } : {},
        },
      ],
      sourceType: 'gene',
      sourceId: `${foundChr}:${regionStart}-${regionEnd}`,
    };
  }

  /**
   * Load a stored construct directly into the active genome browser (without touching
   * original loaded files on disk) and optionally open PlasmidView for circular constructs.
   */
  async openInBrowser(constructId, app, { openPlasmidView = true } = {}) {
    const record = this.get(constructId);
    if (!record) {
      throw new Error(`Construct "${constructId}" not found.`);
    }
    if (!app) {
      throw new Error('GenomeBrowser instance is unavailable.');
    }

    const baseName = record.name.replace(/\s+/g, '_');
    let recordKey = baseName;
    let suffix = 2;
    while (app.currentSequence && Object.prototype.hasOwnProperty.call(app.currentSequence, recordKey)) {
      recordKey = `${baseName}_${suffix++}`;
    }

    app.currentSequence = app.currentSequence || {};
    app.currentAnnotations = app.currentAnnotations || {};
    app.sourceFeatures = app.sourceFeatures || {};

    app.currentSequence[recordKey] = record.sequence;
    app.currentAnnotations[recordKey] = record.features.map(f => ({
      ...f,
      chromosome: recordKey,
    }));
    app.sourceFeatures[recordKey] = {
      organism: recordKey,
      topology: record.topology,
      note: `Construct ${record.constructId} (sha256:${record.sha256.slice(0, 12)})`,
      qualifiers: {
        organism: recordKey,
        note: `Derived construct ${record.constructId} via ${record.operation}`,
      },
    };

    if (typeof app.populateChromosomeSelect === 'function') {
      app.populateChromosomeSelect(Object.keys(app.currentSequence));
    }
    if (typeof app.selectChromosome === 'function') {
      app.selectChromosome(recordKey);
    } else {
      app.currentChromosome = recordKey;
    }

    if (openPlasmidView && record.topology === 'circular' && typeof app.plasmidView?.setOpen === 'function') {
      app.plasmidView.setOpen(true, { revealControls: true });
    }

    // Automatically register designed cloning primers into PrimerManager when available
    let savedPrimerCount = 0;
    if (record.primers?.length && typeof app.primerManager?.addPrimer === 'function') {
      for (const p of record.primers) {
        if (!p?.sequence) continue;
        try {
          await app.primerManager.addPrimer({
            name: p.name || `${recordKey}_${p.role || 'primer'}`,
            sequence: p.sequence,
            fivePrimeTail: p.fivePrimeTail || '',
            tags: ['cloning', record.operation || 'construct'],
            description: `Construct ${record.constructId} (${p.role || 'primer'}, Tm ${p.tm ?? '?'}°C)`,
            source: 'cloning',
          });
          savedPrimerCount++;
        } catch {
          /* Non-fatal if PrimerManager rejects a duplicate or uninitialized store. */
        }
      }
    }

    return {
      success: true,
      constructId: record.constructId,
      recordKey,
      topology: record.topology,
      length: record.length,
      savedPrimerCount,
      plasmidViewOpened: Boolean(openPlasmidView && record.topology === 'circular' && app.plasmidView?.active),
    };
  }
}

if (typeof window !== 'undefined') window.CloningArtifactStore = CloningArtifactStore;
if (typeof module !== 'undefined' && module.exports) module.exports = CloningArtifactStore;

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
    this._parsedFileCache = new Map();
    this._inFlightFileParses = new Map();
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
        const available = [...this.artifacts.values()]
          .slice(-5)
          .map(a => `${a.constructId} (${a.name})`);
        const hint = available.length
          ? ` Live constructId(s) in this session: ${available.join(', ')}. Never reuse constructId values from Knowledge Base or earlier sessions.`
          : ' No constructs exist in this session yet; run design_and_verify_cloning or simulate_cloning first.';
        throw new Error(`Unknown constructId "${ref.constructId}".${hint}`);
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

    const clusterGenes = this._extractClusterGeneNames(ref);
    if ((ref.geneName || ref.featureName || clusterGenes) && (ref.start !== undefined || ref.end !== undefined)) {
      const label = clusterGenes ? clusterGenes.join(', ') : ref.geneName || ref.featureName;
      throw new Error(
        `Ambiguous SequenceRef: specify either geneName/geneNames/featureName ("${label}") OR explicit start/end coordinates (${ref.start ?? ''}..${ref.end ?? ''}), not both. Omit geneName to extract a genomic region/operon, or use upstreamBp/downstreamBp to extend genes.`
      );
    }

    if (clusterGenes) {
      return this._resolveGeneCluster(app, clusterGenes, ref.chromosome, {
        upstreamBp: Number(ref.upstreamBp) || 0,
        downstreamBp: Number(ref.downstreamBp) || 0,
        name: ref.name,
      });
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

  /**
   * Look up an already-authorized, cached parsed sequence file by its record/chromosome name
   * (e.g. "U00096" after design_primers or simulate_cloning parsed ECOLI.gbk).
   * Returns null if not cached; never performs disk I/O.
   */
  findCachedParsedFileByName(name) {
    const target = String(name || '').trim();
    if (!target) return null;
    for (const [filePath, parsed] of this._parsedFileCache.entries()) {
      if (parsed && parsed.name === target) {
        return { ...parsed, sourceFilePath: filePath };
      }
    }
    return null;
  }

  /**
   * Async SequenceRef resolver that additionally supports reading GenBank (.gb/.gbk/.genbank)
   * and FASTA (.fa/.fasta/.fna) files directly from `ref.filePath` (or a file-path string)
   * without overwriting or needing to open another browser tab.
   *
   * Supports:
   *   - `{ filePath: '/path/to/PBR322.gb' }`
   *   - `{ filePath: '/path/to/ECOLI.gbk', geneName: 'lysC', upstreamBp: 0, downstreamBp: 0 }`
   *   - `{ filePath: '/path/to/ECOLI.gbk', start: 1, end: 1500 }`
   *   - All synchronous SequenceRef forms (`constructId`, `chromosome`, `geneName`, `sequence`)
   */
  async resolveSequenceRefAsync(ref, app = null, { toolName = 'design_and_verify_cloning' } = {}) {
    const looksLikeFilePath = str =>
      typeof str === 'string' &&
      /\.(?:gb|gbk|genbank|fa|fasta|fna)(?:\.gz)?$/i.test(str.trim()) &&
      !this.get(str.trim()) &&
      !app?.currentSequence?.[str.trim()];

    if (typeof ref === 'string' && looksLikeFilePath(ref)) {
      return await this._resolveFromFilePath({ filePath: ref.trim() }, toolName);
    }
    if (ref && typeof ref === 'object' && ref.filePath) {
      return await this._resolveFromFilePath(ref, toolName);
    }
    return this.resolveSequenceRef(ref, app);
  }

  async _readSequenceFileText(filePath, toolName = 'design_and_verify_cloning') {
    const cleanPath = String(filePath || '').trim();
    if (!cleanPath) throw new Error('filePath is empty.');

    // Hardened Electron renderer path: authorize read-only access via IPC, then read via readFile IPC
    if (typeof window !== 'undefined' && window.electronAPI?.readFile) {
      if (typeof window.electronAPI.authorizeFileLoad === 'function') {
        const auth = await window.electronAPI.authorizeFileLoad(cleanPath, toolName);
        if (auth && auth.success === false) {
          throw new Error(auth.error || `File could not be authorized for read-only cloning access: ${cleanPath}`);
        }
      }
      const res = await window.electronAPI.readFile(cleanPath);
      if (!res?.success || typeof res.data !== 'string') {
        throw new Error(res?.error || `Failed to read sequence file: ${cleanPath}`);
      }
      return res.data;
    }

    // Node / unit-test path
    if (typeof require === 'function') {
      const fs = require('fs');
      return await fs.promises.readFile(cleanPath, 'utf8');
    }
    throw new Error(`No file reader available to load "${cleanPath}".`);
  }

  async _resolveFromFilePath(ref, toolName) {
    const filePath = String(ref.filePath || '').trim();
    let parsed = this._parsedFileCache.get(filePath);
    if (!parsed) {
      let pending = this._inFlightFileParses.get(filePath);
      if (!pending) {
        pending = (async () => {
          const text = await this._readSequenceFileText(filePath, toolName);
          const result = CloningArtifactStore.parseSequenceFileText(text, filePath);
          if (this._parsedFileCache.size >= 12) {
            const oldest = this._parsedFileCache.keys().next().value;
            this._parsedFileCache.delete(oldest);
          }
          this._parsedFileCache.set(filePath, result);
          return result;
        })().finally(() => {
          this._inFlightFileParses.delete(filePath);
        });
        this._inFlightFileParses.set(filePath, pending);
      }
      parsed = await pending;
    }

    // Build a lightweight virtual browser view so geneName / start-end extraction reuses exact logic
    const virtualApp = {
      currentChromosome: parsed.name,
      currentSequence: { [parsed.name]: parsed.sequence },
      currentAnnotations: { [parsed.name]: parsed.features },
      sourceFeatures: { [parsed.name]: { topology: parsed.topology } },
    };

    const clusterGenes = this._extractClusterGeneNames(ref);
    if ((ref.geneName || ref.featureName || clusterGenes) && (ref.start !== undefined || ref.end !== undefined)) {
      const label = clusterGenes ? clusterGenes.join(', ') : ref.geneName || ref.featureName;
      throw new Error(
        `Ambiguous SequenceRef: specify either geneName/geneNames/featureName ("${label}") OR explicit start/end coordinates (${ref.start ?? ''}..${ref.end ?? ''}), not both. Omit geneName to extract a genomic region/operon, or use upstreamBp/downstreamBp to extend genes.`
      );
    }

    if (clusterGenes) {
      const resolvedCluster = this._resolveGeneCluster(virtualApp, clusterGenes, parsed.name, {
        upstreamBp: Number(ref.upstreamBp) || 0,
        downstreamBp: Number(ref.downstreamBp) || 0,
        name: ref.name,
      });
      return {
        ...resolvedCluster,
        sourceFilePath: filePath,
      };
    }

    if (ref.geneName || ref.featureName) {
      const resolvedGene = this._resolveGeneFeature(virtualApp, ref.geneName || ref.featureName, parsed.name, {
        upstreamBp: Number(ref.upstreamBp) || 0,
        downstreamBp: Number(ref.downstreamBp) || 0,
      });
      return {
        ...resolvedGene,
        sourceFilePath: filePath,
      };
    }

    if (ref.start !== undefined && ref.end !== undefined) {
      const slice = this._resolveChromosomeRecord(virtualApp, parsed.name, ref.start, ref.end);
      return { ...slice, sourceFilePath: filePath };
    }

    return {
      sequence: parsed.sequence,
      topology: ref.topology || parsed.topology,
      name: ref.name || parsed.name,
      features: parsed.features.map(f => ({ ...f })),
      sourceType: 'file',
      sourceId: filePath,
      sourceFilePath: filePath,
    };
  }

  /**
   * Fast, deterministic GenBank & FASTA parser supporting multi-MB bacterial genomes
   * (e.g., 25 MB E. coli GenBank) and circular plasmids (e.g., pBR322).
   */
  static parseSequenceFileText(text, filePath = 'sequence') {
    const raw = String(text || '');
    const trimmed = raw.trimStart();
    const baseName =
      String(filePath || 'sequence')
        .split(/[\\/]/)
        .pop()
        .replace(/\.[^.]+$/, '') || 'sequence';

    if (trimmed.startsWith('>')) {
      const lines = raw.split(/\r?\n/);
      const header = lines[0].slice(1).trim();
      const name = header.split(/\s+/)[0] || baseName;
      const topology = /circular/i.test(header) ? 'circular' : 'linear';
      const chunks = [];
      for (let i = 1; i < lines.length; i++) {
        const line = lines[i];
        if (line.startsWith('>')) break; // first record
        chunks.push(line.replace(/[^ACGTNacgtn]/g, ''));
      }
      const sequence = chunks.join('').toUpperCase();
      if (!sequence) throw new Error(`FASTA file "${filePath}" contained no DNA bases.`);
      return { name, sequence, topology, features: [] };
    }

    if (!/^LOCUS\s+/m.test(trimmed.slice(0, 512))) {
      const cleaned = raw.replace(/[^ACGTNacgtn]/g, '').toUpperCase();
      if (cleaned.length >= 12) {
        return { name: baseName, sequence: cleaned, topology: 'linear', features: [] };
      }
      throw new Error(`Unrecognized sequence file format for "${filePath}". Expected GenBank or FASTA.`);
    }

    // Parse LOCUS line
    const locusEnd = raw.indexOf('\n');
    const locusLine = locusEnd === -1 ? raw : raw.slice(0, locusEnd);
    const locusTokens = locusLine.trim().split(/\s+/);
    const name = locusTokens[1] || baseName;
    const topology = /\bcircular\b/i.test(locusLine) ? 'circular' : 'linear';

    // Locate ORIGIN section cleanly without catastrophic regexes
    const originMatch = /\r?\nORIGIN[^\r\n]*\r?\n/.exec(raw);
    if (!originMatch) {
      throw new Error(`GenBank file "${filePath}" is missing an ORIGIN sequence block.`);
    }
    const seqStart = originMatch.index + originMatch[0].length;
    const endMarkerIdx = raw.indexOf('\n//', seqStart);
    const seqBlock = endMarkerIdx === -1 ? raw.slice(seqStart) : raw.slice(seqStart, endMarkerIdx);
    const sequence = seqBlock.replace(/[^ACGTNacgtn]/g, '').toUpperCase();
    if (!sequence) {
      throw new Error(`GenBank file "${filePath}" ORIGIN block contained no DNA bases.`);
    }

    // Parse FEATURES table (fast single-pass line scan)
    const features = [];
    const featHeaderMatch = /\r?\nFEATURES\s+Location\/Qualifiers[^\r\n]*\r?\n/.exec(raw.slice(0, originMatch.index));
    if (featHeaderMatch) {
      const featBlock = raw.slice(featHeaderMatch.index + featHeaderMatch[0].length, originMatch.index);
      const lines = featBlock.split(/\r?\n/);
      let current = null;
      let lastQualKey = null;

      const flushFeature = () => {
        if (!current) return;
        const loc = current.rawLocation.replace(/\s+/g, '');
        const strand = loc.startsWith('complement(') ? -1 : 1;
        const coords = [...loc.matchAll(/(\d+)\.\.>?(\d+)/g)];
        let start = null;
        let end = null;
        if (coords.length > 0) {
          start = Number(coords[0][1]);
          end = Number(coords[coords.length - 1][2]);
        } else {
          const single = loc.match(/(\d+)/);
          if (single) {
            start = Number(single[1]);
            end = start;
          }
        }
        if (Number.isFinite(start) && Number.isFinite(end) && end >= start) {
          const quals = current.qualifiers;
          const featName =
            quals.gene || quals.locus_tag || quals.label || quals.product || quals.note || current.type;
          features.push({
            type: current.type,
            name: String(featName),
            start,
            end,
            strand,
            qualifiers: quals,
          });
        }
        current = null;
        lastQualKey = null;
      };

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line) continue;
        // New feature key starts at col 5 (5 spaces + non-space key + spaces + location)
        if (line.length > 21 && line.startsWith('     ') && line[5] !== ' ') {
          flushFeature();
          const type = line.slice(5, 21).trim();
          const locPart = line.slice(21).trim();
          // Skip 'source' mega-feature to keep feature array lean
          if (type === 'source') {
            current = null;
            continue;
          }
          current = { type, rawLocation: locPart, qualifiers: {} };
          lastQualKey = null;
        } else if (current && line.startsWith('                     ')) {
          const content = line.slice(21);
          if (content.startsWith('/')) {
            const eq = content.indexOf('=');
            if (eq !== -1) {
              const key = content.slice(1, eq).trim();
              let val = content.slice(eq + 1).trim();
              if (val.startsWith('"')) val = val.slice(1);
              if (val.endsWith('"')) val = val.slice(0, -1);
              if (key !== 'translation') {
                current.qualifiers[key] = val;
              }
              lastQualKey = key;
            } else {
              const key = content.slice(1).trim();
              current.qualifiers[key] = true;
              lastQualKey = null;
            }
          } else if (lastQualKey === null) {
            current.rawLocation += content.trim();
          } else if (lastQualKey !== 'translation' && typeof current.qualifiers[lastQualKey] === 'string') {
            let cont = content.trim();
            if (cont.endsWith('"')) cont = cont.slice(0, -1);
            current.qualifiers[lastQualKey] = `${current.qualifiers[lastQualKey]} ${cont}`.trim();
          }
        }
      }
      flushFeature();
    }

    return { name, sequence, topology, features };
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

  _extractClusterGeneNames(ref) {
    if (!ref || typeof ref !== 'object') return null;
    if (Array.isArray(ref.geneNames) && ref.geneNames.length > 0) {
      const cleaned = ref.geneNames.map(v => String(v || '').trim()).filter(Boolean);
      return cleaned.length > 0 ? cleaned : null;
    }
    const startGene = ref.startGene || ref.fromGene;
    const endGene = ref.endGene || ref.toGene;
    if (startGene && endGene) {
      return [String(startGene).trim(), String(endGene).trim()].filter(Boolean);
    }
    return null;
  }

  _findAnnotationFeature(app, geneName, preferredChromosome = null) {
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
    return { found, foundChr };
  }

  _resolveGeneCluster(app, geneNames, preferredChromosome = null, { upstreamBp = 0, downstreamBp = 0, name = null } = {}) {
    if (!Array.isArray(geneNames) || geneNames.length === 0) {
      throw new Error('geneNames must contain at least one gene name.');
    }
    if (geneNames.length === 1) {
      return this._resolveGeneFeature(app, geneNames[0], preferredChromosome, { upstreamBp, downstreamBp });
    }

    const matches = [];
    const missing = [];
    for (const gene of geneNames) {
      const { found, foundChr } = this._findAnnotationFeature(app, gene, preferredChromosome);
      if (!found || !foundChr) {
        missing.push(gene);
      } else {
        matches.push({ query: gene, feature: found, chromosome: foundChr });
      }
    }
    if (missing.length > 0) {
      throw new Error(
        `Could not locate gene(s) ${missing.map(g => `"${g}"`).join(', ')} in the genome annotations.`
      );
    }

    const chromosomes = [...new Set(matches.map(m => m.chromosome))];
    if (chromosomes.length > 1) {
      throw new Error(
        `Gene cluster spans multiple chromosomes (${chromosomes.join(', ')}); specify genes on a single chromosome/record.`
      );
    }
    const foundChr = chromosomes[0];
    const fullSeq = app?.currentSequence?.[foundChr];
    if (!fullSeq) throw new Error(`Sequence for chromosome "${foundChr}" is unavailable.`);

    const clusterStart = Math.max(1, Math.min(...matches.map(m => Number(m.feature.start))));
    const clusterEnd = Math.min(fullSeq.length, Math.max(...matches.map(m => Number(m.feature.end))));
    const isReverse = matches.every(m => m.feature.strand === -1 || m.feature.strand === '-');
    const regionStart = Math.max(1, isReverse ? clusterStart - downstreamBp : clusterStart - upstreamBp);
    const regionEnd = Math.min(fullSeq.length, isReverse ? clusterEnd + upstreamBp : clusterEnd + downstreamBp);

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

    const allFeatures = app?.currentAnnotations?.[foundChr] || [];
    const mappedFeatures = allFeatures
      .filter(f => Number(f.start) >= regionStart && Number(f.end) <= regionEnd)
      .map(f => {
        const fStart = Number(f.start);
        const fEnd = Number(f.end);
        const fStrand = f.strand === -1 || f.strand === '-' ? -1 : 1;
        return {
          ...f,
          start: isReverse ? regionEnd - fEnd + 1 : fStart - regionStart + 1,
          end: isReverse ? regionEnd - fStart + 1 : fEnd - regionStart + 1,
          strand: isReverse ? -fStrand : fStrand,
          qualifiers: f.qualifiers ? { ...f.qualifiers } : {},
        };
      });

    const clusterLabel =
      name ||
      matches
        .map(m => m.feature.name || m.feature.qualifiers?.gene || m.feature.qualifiers?.locus_tag || m.query)
        .join('_');

    return {
      sequence: seq,
      topology: 'linear',
      name: clusterLabel,
      chromosome: foundChr,
      geneStart: clusterStart,
      geneEnd: clusterEnd,
      genomicStart: regionStart,
      genomicEnd: regionEnd,
      geneStrand: isReverse ? '-' : '+',
      clusterGenes: matches.map(m => m.feature.name || m.feature.qualifiers?.gene || m.query),
      features: mappedFeatures,
      sourceType: 'gene_cluster',
      sourceId: `${foundChr}:${regionStart}-${regionEnd}`,
    };
  }

  _resolveGeneFeature(app, geneName, preferredChromosome = null, { upstreamBp = 0, downstreamBp = 0 } = {}) {
    const { found, foundChr } = this._findAnnotationFeature(app, geneName, preferredChromosome);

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
      geneStart: fStart,
      geneEnd: fEnd,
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
  async openInBrowser(constructId, app, { openPlasmidView = true, savePrimers = true } = {}) {
    const record = this.get(constructId);
    if (!record) {
      throw new Error(`Construct "${constructId}" not found.`);
    }
    if (!app) {
      throw new Error('GenomeBrowser instance is unavailable.');
    }

    if (app.loadedGenomePath || Object.keys(app.currentSequence || {}).length || app.actionManager?.actions?.length) {
      throw new Error('Open this product in a separate genome tab or export it first.');
    }
    app.genomeLoadId = record.constructId;
    app.loadedGenomeSourceSha256 = null;
    app.molecularProductId = record.constructId;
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
    if (typeof app.exportManager?.updateExportMenuState === 'function') {
      app.exportManager.updateExportMenuState();
    }
    if (typeof app.viewManager?.onGenomeLoaded === 'function') {
      app.viewManager.onGenomeLoaded(app.currentSequence, app.loadedGenomePath || null);
    }
    if (typeof app.selectChromosome === 'function') {
      app.selectChromosome(recordKey);
    } else {
      app.currentChromosome = recordKey;
    }

    // Dismiss the empty-tab welcome screen, enable GenBank tracks, and update the tab title
    app.currentGenomeName = recordKey;
    if (typeof app.updateFileInfo === 'function') {
      app.updateFileInfo();
    }
    if (typeof app.hideWelcomeScreen === 'function') {
      app.hideWelcomeScreen();
    }
    if (typeof app.fileManager?.autoEnableTracksForFileType === 'function') {
      app.fileManager.autoEnableTracksForFileType('.gbk');
    }
    if (typeof app.fileManager?.updateLoadedFilesList === 'function') {
      app.fileManager.updateLoadedFilesList();
    }
    if (typeof app.updateAppTitle === 'function') {
      app.updateAppTitle();
    }
    if (typeof window !== 'undefined' && typeof window.ipcRenderer?.send === 'function') {
      try {
        window.ipcRenderer.send('update-window-genome-name', {
          genomeName: recordKey,
          genomeId: record.constructId,
          sourceSha256: record.sha256,
          loadId: record.constructId,
        });
      } catch {
        /* Non-fatal outside Electron multi-tab host. */
      }
    }

    if (openPlasmidView && record.topology === 'circular' && typeof app.plasmidView?.setOpen === 'function') {
      app.plasmidView.setOpen(true, { revealControls: true });
    }

    // Automatically register designed cloning primers into PrimerManager when available
    let savedPrimerCount = 0;
    const savedPrimers = [];
    if (savePrimers && record.primers?.length && typeof app.primerManager?.addPrimer === 'function') {
      for (const p of record.primers) {
        if (!p?.sequence) continue;
        const requestedName = p.name || `${recordKey}_${p.role || 'primer'}`;
        try {
          const added = await app.primerManager.addPrimer(
            {
              name: requestedName,
              sequence: p.sequence,
              fivePrimeTail: p.fivePrimeTail || '',
              tags: ['cloning', record.operation || 'construct'],
              description: `Construct ${record.constructId} (${p.role || 'primer'}, Tm ${p.tm ?? '?'}°C)`,
              source: 'cloning',
            },
            { onNameConflict: 'rename', returnMeta: true }
          );
          savedPrimerCount++;
          savedPrimers.push({
            name: added?.savedName || added?.primer?.name || added?.name || requestedName,
            requestedName,
            role: p.role || 'primer',
            success: true,
            target: 'construct_tab',
            chromosome: recordKey,
          });
        } catch (err) {
          savedPrimers.push({
            name: requestedName,
            requestedName,
            role: p.role || 'primer',
            success: false,
            target: 'construct_tab',
            chromosome: recordKey,
            error: err?.message || String(err),
          });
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
      savedPrimers,
      plasmidViewOpened: Boolean(openPlasmidView && record.topology === 'circular' && app.plasmidView?.active),
    };
  }
}

if (typeof window !== 'undefined') window.CloningArtifactStore = CloningArtifactStore;
if (typeof module !== 'undefined' && module.exports) module.exports = CloningArtifactStore;

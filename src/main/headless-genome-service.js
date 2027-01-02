'use strict';
// @ts-check

const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { getGenomeFileFormat } = require('../shared/genome-file-formats');
const { readGenomeSource } = require('./genome-source');
const { computeGcStats, parseGenomeText, reverseComplement, iupacToRegExp } = require('./headless-genome-parser');

const DEFAULT_MAX_DATASETS = 16;
const DEFAULT_MAX_TOTAL_BYTES = 256 * 1024 * 1024; // 256 MiB in-memory budget
const MAX_SEQUENCE_SLICE_BP = 500000;
const MAX_SEARCH_RESULTS = 200;

const SUPPORTED_HEADLESS_TOOLS = Object.freeze([
  'get_genome_info',
  'get_chromosome_list',
  'get_current_state',
  'get_sequence',
  'calc_region_gc',
  'compute_gc',
  'search_features',
  'find_gene_by_name',
  'search_gene_by_name',
  'get_gene_details',
  'get_gene_info',
  'get_nearby_features',
  'search_sequence_motif',
]);

function resultLimit(params, fallback = 50, maximum = MAX_SEARCH_RESULTS) {
  const limit = Number(params.max_results ?? params.maxResults ?? fallback);
  if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('Expected a positive integer result limit');
  return Math.min(limit, maximum);
}

function firstQualifier(qualifiers, key) {
  const val = qualifiers?.[key];
  if (Array.isArray(val)) return val[0] ?? null;
  return val ?? null;
}

function qualifierValues(qualifiers, key) {
  const val = qualifiers?.[key];
  if (val === undefined || val === null) return [];
  return Array.isArray(val) ? val.map(String) : [String(val)];
}

function estimateDatasetBytes(parsed) {
  let bytes = parsed.totalLength;
  // Rough accounting for parsed annotation objects in V8 heap
  bytes += parsed.totalFeatures * 512;
  return bytes;
}

class HeadlessGenomeService {
  /**
   * @param {{ maxDatasets?: number, maxTotalBytes?: number, readSource?: typeof readGenomeSource }} [options]
   */
  constructor({
    maxDatasets = DEFAULT_MAX_DATASETS,
    maxTotalBytes = DEFAULT_MAX_TOTAL_BYTES,
    readSource = readGenomeSource,
  } = {}) {
    this.maxDatasets = maxDatasets;
    this.maxTotalBytes = maxTotalBytes;
    this.readSource = readSource;
    /** @type {Map<string, any>} */
    this.datasets = new Map();
    this.totalBytes = 0;
  }

  toDescriptor(dataset) {
    return {
      windowId: dataset.windowId,
      genomeId: dataset.genomeId,
      sourceSha256: dataset.sourceSha256,
      genomeName: dataset.genomeName,
      format: dataset.format,
      loadedAt: dataset.loadedAt,
      loadId: dataset.loadId,
      chromosomeCount: dataset.data.chromosomes.length,
      totalLength: dataset.data.totalLength,
      totalFeatures: dataset.data.totalFeatures,
      estimatedBytes: dataset.estimatedBytes,
      headlessGenome: true,
    };
  }

  get(datasetId) {
    return this.datasets.get(datasetId) || null;
  }

  has(datasetId) {
    return this.datasets.has(datasetId);
  }

  list() {
    return Array.from(this.datasets.values(), ds => this.toDescriptor(ds));
  }

  getStats() {
    return {
      count: this.datasets.size,
      maxDatasets: this.maxDatasets,
      totalBytes: this.totalBytes,
      maxTotalBytes: this.maxTotalBytes,
    };
  }

  unload(datasetId) {
    const existing = this.datasets.get(datasetId);
    if (!existing) return false;
    this.datasets.delete(datasetId);
    this.totalBytes = Math.max(0, this.totalBytes - existing.estimatedBytes);
    return true;
  }

  clear() {
    this.datasets.clear();
    this.totalBytes = 0;
  }

  /**
   * Load an authorized FASTA or GenBank file into the headless genome pool.
   * Callers MUST verify file access via assertAllowedFileAccess or a user dialog first.
   *
   * @param {string} filePath
   */
  async loadFromFile(filePath) {
    const format = getGenomeFileFormat(filePath);
    if (!format) {
      throw new Error(
        'Unsupported genome file format. Only FASTA (.fa/.fasta/.fna) and GenBank (.gb/.gbk/.gbff) files are supported.'
      );
    }

    const source = await this.readSource(filePath, { includeText: true });

    // Reuse an identical already-loaded dataset (same canonical path + content hash).
    let staleDatasetId = null;
    for (const [id, existing] of this.datasets.entries()) {
      if (existing.genomeId === source.genomeId) {
        if (existing.sourceSha256 === source.sha256) {
          return this.toDescriptor(existing);
        }
        staleDatasetId = id;
        break;
      }
    }

    const projectedCount = staleDatasetId ? this.datasets.size : this.datasets.size + 1;
    if (projectedCount > this.maxDatasets) {
      throw new Error(
        `Headless genome limit reached (${this.maxDatasets} datasets). Unload an unused background genome before loading another.`
      );
    }
    const parsed = parseGenomeText(source.text, format);
    const estimatedBytes = estimateDatasetBytes(parsed);

    const existingBytes = staleDatasetId ? this.datasets.get(staleDatasetId).estimatedBytes : 0;
    const projectedBytes = this.totalBytes - existingBytes + estimatedBytes;

    if (projectedBytes > this.maxTotalBytes) {
      const limitMiB = Math.round(this.maxTotalBytes / (1024 * 1024));
      throw new Error(
        `Headless genome memory budget exceeded (${limitMiB} MiB). Unload unused background genomes before loading this file.`
      );
    }

    if (staleDatasetId) {
      this.unload(staleDatasetId);
    }

    const dataset = {
      windowId: `headless_${randomUUID()}`,
      loadId: randomUUID(),
      genomeId: source.genomeId,
      sourceSha256: source.sha256,
      sourceVersion: source.version,
      genomeName: path.basename(filePath),
      format,
      loadedAt: new Date().toISOString(),
      estimatedBytes,
      data: parsed,
    };

    this.datasets.set(dataset.windowId, dataset);
    this.totalBytes += estimatedBytes;
    return this.toDescriptor(dataset);
  }

  /**
   * Execute a read-only genomic tool against a loaded headless dataset.
   */
  query(datasetId, toolName, parameters = {}) {
    const dataset = this.datasets.get(datasetId);
    if (!dataset) {
      throw new Error(`Headless genome dataset '${datasetId}' is not loaded.`);
    }

    const params = parameters && typeof parameters === 'object' ? parameters : {};
    if (
      params.expected_genome &&
      String(params.expected_genome).trim().toLowerCase() !== dataset.genomeName.toLowerCase()
    ) {
      throw Object.assign(new Error(`Genome mismatch for headless dataset '${dataset.genomeName}'.`), {
        errorCode: 'GENOME_MISMATCH',
        sideEffectsOccurred: false,
      });
    }
    if (params.targetViewId !== undefined) {
      throw new Error('A headless genome dataset has no live view.');
    }

    for (const [canonical, alias] of [
      ['max_results', 'maxResults'],
      ['feature_type', 'featureType'],
      ['case_sensitive', 'caseSensitive'],
      ['exact_match', 'exactMatch'],
      ['max_mismatches', 'maxMismatches'],
      ['both_strands', 'bothStrands'],
    ]) {
      if (params[canonical] !== undefined && params[alias] !== undefined && params[canonical] !== params[alias]) {
        throw new Error('Conflicting headless parameters: ' + canonical + ' and ' + alias);
      }
    }
    const provenance = {
      headlessGenome: true,
      loadedAt: dataset.loadedAt,
      genomeName: dataset.genomeName,
      format: dataset.format,
    };

    let result;
    switch (toolName) {
      case 'get_genome_info':
        result = this._getGenomeInfo(dataset, params);
        break;
      case 'get_chromosome_list':
        result = this._getChromosomeList(dataset);
        break;
      case 'get_current_state':
        result = this._getCurrentState(dataset);
        break;
      case 'get_sequence':
        result = this._getSequence(dataset, params);
        break;
      case 'compute_gc': {
        const stats = require('../shared/sequence-composition')(params.sequence);
        result = { success: true, ...stats, gcPercent: stats.gcContent };
        break;
      }
      case 'calc_region_gc':
        result = this._calcRegionGc(dataset, params);
        break;
      case 'search_features':
        result = this._searchFeatures(dataset, params);
        break;
      case 'find_gene_by_name':
        result = this._findGeneByName(dataset, params);
        break;
      case 'search_gene_by_name':
        result = this._searchGeneByName(dataset, params);
        break;
      case 'get_gene_details':
      case 'get_gene_info':
        result = this._getGeneDetails(dataset, params);
        break;
      case 'get_nearby_features':
        result = this._getNearbyFeatures(dataset, params);
        break;
      case 'search_sequence_motif':
        result = this._searchSequenceMotif(dataset, params);
        break;
      default:
        throw new Error(
          `Headless genome datasets are read-only and do not support '${toolName}'. ` +
            `Supported tools: ${SUPPORTED_HEADLESS_TOOLS.join(', ')}. Open the genome file in a tab for navigation or editing.`
        );
    }

    return {
      success: result.success !== false,
      result: { ...result, ...provenance },
      executedVia: 'HeadlessGenomeService',
    };
  }

  _resolveChromosome(dataset, requested) {
    if (requested && dataset.data.sequences[requested] !== undefined) {
      return requested;
    }
    if (!requested && dataset.data.chromosomes.length === 1) {
      return dataset.data.chromosomes[0];
    }
    if (!requested) {
      throw new Error(
        `Parameter "chromosome" is required when dataset '${dataset.genomeName}' has multiple chromosomes: [${dataset.data.chromosomes.join(', ')}]`
      );
    }
    throw new Error(
      `Chromosome '${requested}' not found in '${dataset.genomeName}'. Available: [${dataset.data.chromosomes.join(', ')}]`
    );
  }

  _getGenomeInfo(dataset, params) {
    const { data, genomeName } = dataset;
    const genomeInfo = {
      name: genomeName,
      length: data.totalLength,
    };
    if (params.include_chromosomes !== false) {
      genomeInfo.chromosomes = [...data.chromosomes];
    }
    if (params.include_statistics !== false) {
      genomeInfo.statistics = { chromosomeStats: { ...data.chromosomeStats } };
    }
    if (params.include_annotations !== false) {
      genomeInfo.annotations = {
        hasData: data.totalFeatures > 0 || data.format === 'genbank',
        totalFeatures: data.totalFeatures,
        featureCounts: { ...data.featureCounts },
      };
    }
    return { success: true, genomeInfo };
  }

  _getChromosomeList(dataset) {
    const { data } = dataset;
    return {
      chromosomes: data.chromosomes.map(name => ({
        name,
        length: data.chromosomeStats[name].length,
        topology: data.topology[name] || 'linear',
        isSelected: false,
      })),
      count: data.chromosomes.length,
      currentChromosome: null,
    };
  }

  _getCurrentState(dataset) {
    const { data } = dataset;
    return {
      availableChromosomes: [...data.chromosomes],
      availableChromosomeCount: data.chromosomes.length,
      sequenceLength: data.totalLength,
      annotationsCount: data.totalFeatures,
      currentChromosome: null,
      currentPosition: null,
    };
  }

  _getSequence(dataset, params) {
    const chromosome = this._resolveChromosome(dataset, params.chromosome || params.chr || params.contig);
    const fullSeq = dataset.data.sequences[chromosome];
    const start = Number(params.start);
    const end = Number(params.end);
    if (!Number.isInteger(start) || !Number.isInteger(end)) {
      throw new Error('get_sequence requires integer start and end coordinates (1-based inclusive).');
    }
    if (start < 1 || end < 1 || start > fullSeq.length || end > fullSeq.length || start > end) {
      throw new Error(`Region ${chromosome}:${start}-${end} is outside chromosome bounds (1-${fullSeq.length}).`);
    }
    if (end - start + 1 > MAX_SEQUENCE_SLICE_BP) {
      throw new Error(
        `Requested sequence length (${end - start + 1} bp) exceeds the ${MAX_SEQUENCE_SLICE_BP} bp headless query limit.`
      );
    }
    const slice = fullSeq.slice(start - 1, end);
    const result = {
      chromosome,
      start,
      end,
      sequence: slice,
      length: slice.length,
    };
    if (params.strand === '-' || params.strand === 'both') {
      const rc = reverseComplement(slice);
      if (params.strand === '-') result.sequence = rc;
      else result.reverseComplement = rc;
    }
    if (params.strand) result.strand = params.strand;
    return result;
  }

  _calcRegionGc(dataset, params) {
    const chromosome = this._resolveChromosome(dataset, params.chromosome || params.chr || params.contig);
    const fullSeq = dataset.data.sequences[chromosome];
    const start = params.start !== undefined ? Number(params.start) : 1;
    const end = params.end !== undefined ? Number(params.end) : fullSeq.length;
    if (!Number.isInteger(start) || !Number.isInteger(end)) {
      throw new Error('calc_region_gc requires integer start and end coordinates.');
    }
    if (start < 1 || end < 1 || start > fullSeq.length || end > fullSeq.length || start > end) {
      throw new Error(`Region ${chromosome}:${start}-${end} is outside chromosome bounds (1-${fullSeq.length}).`);
    }
    const slice = fullSeq.slice(start - 1, end);
    const stats = computeGcStats(slice);
    return {
      success: true,
      chromosome,
      start,
      end,
      length: stats.length,
      gcCount: stats.gcCount,
      gcPercent: stats.gcPercent,
      composition: stats.composition,
    };
  }

  _searchFeatures(dataset, params) {
    const query = String(params.query || '').trim();
    if (!query) {
      throw new Error('search_features requires a non-empty "query" parameter.');
    }
    const caseSensitive = Boolean(params.caseSensitive ?? params.case_sensitive ?? false);
    const exactMatch = Boolean(params.exactMatch ?? params.exact_match ?? false);
    const featureType = params.featureType ?? params.feature_type ?? null;
    const maxResults = resultLimit(params, 50, 1000);
    const needle = caseSensitive ? query : query.toLowerCase();

    const matches = value => {
      if (value === undefined || value === null) return false;
      const text = caseSensitive ? String(value) : String(value).toLowerCase();
      return exactMatch ? text === needle : text.includes(needle);
    };

    const results = [];
    const chromosomes = params.chromosome
      ? [this._resolveChromosome(dataset, params.chromosome)]
      : dataset.data.chromosomes;
    for (const chromosome of chromosomes) {
      for (const feature of dataset.data.annotations[chromosome] || []) {
        if (featureType && String(feature.type).toLowerCase() !== String(featureType).toLowerCase()) continue;
        const quals = feature.qualifiers || {};
        const hit =
          matches(feature.type) ||
          [quals.label].flat().some(label => typeof label === 'string' && matches(label)) ||
          qualifierValues(quals, 'gene').some(matches) ||
          qualifierValues(quals, 'locus_tag').some(matches) ||
          qualifierValues(quals, 'product').some(matches) ||
          qualifierValues(quals, 'note').some(matches) ||
          qualifierValues(quals, 'EC_number').some(matches);
        if (!hit) continue;
        results.push({
          chromosome,
          annotation: {
            start: feature.start,
            end: feature.end,
            type: feature.type,
            strand: feature.strand,
            qualifiers: {
              gene: quals.gene,
              label: quals.label,
              locus_tag: quals.locus_tag,
              product: quals.product,
            },
          },
        });
        if (results.length > maxResults) break;
      }
      if (results.length > maxResults) break;
    }

    return {
      query,
      caseSensitive,
      results: results.slice(0, maxResults),
      truncated: results.length > maxResults,
      limit: maxResults,
      count: Math.min(maxResults, results.length),
    };
  }

  _matchGenes(
    dataset,
    name,
    {
      exactMatch = false,
      caseSensitive = false,
      includeProduct = false,
      includeLabel = false,
      maxResults = 20,
      chromosome: requested,
    } = {}
  ) {
    const raw = String(name || '').trim();
    if (!raw) throw new Error('Gene name is required.');
    const needle = caseSensitive ? raw : raw.toLowerCase();
    const check = val => {
      const text = caseSensitive ? String(val) : String(val).toLowerCase();
      return exactMatch ? text === needle : text.includes(needle);
    };

    const hits = [];
    for (const chromosome of requested ? [this._resolveChromosome(dataset, requested)] : dataset.data.chromosomes) {
      for (const feature of dataset.data.annotations[chromosome] || []) {
        const quals = feature.qualifiers || {};
        const geneMatch = qualifierValues(quals, 'gene').some(check);
        const locusMatch = qualifierValues(quals, 'locus_tag').some(check);
        const productMatch = includeProduct && qualifierValues(quals, 'product').some(check);
        const labels =
          includeLabel && quals.label && /^(gene|CDS)$/i.test(feature.type)
            ? [quals.label].flat().filter(label => typeof label === 'string' && check(label))
            : [];
        if (!geneMatch && !locusMatch && !productMatch && !labels.length) continue;
        const exact =
          qualifierValues(quals, 'gene').some(v => (caseSensitive ? v === raw : v.toLowerCase() === needle)) ||
          qualifierValues(quals, 'locus_tag').some(v => (caseSensitive ? v === raw : v.toLowerCase() === needle));
        const exactLabel = labels.find(value => (caseSensitive ? value : value.toLowerCase()) === needle);
        if (!exact && (exactLabel || (labels.length && !geneMatch && !locusMatch))) {
          hits.push({
            chromosome,
            feature,
            score: exactLabel ? 1.5 : 0.5,
            matchedField: 'label',
            matchedValue: exactLabel || labels[0],
          });
        } else {
          hits.push({ chromosome, feature, score: exact ? 2 : geneMatch || locusMatch ? 1 : 0 });
        }
      }
    }
    hits.sort((a, b) => b.score - a.score || Number(b.feature.type === 'CDS') - Number(a.feature.type === 'CDS'));
    return hits.slice(0, maxResults);
  }

  _findGeneByName(dataset, params) {
    if (params.navigate_to_gene === true) {
      throw new Error('A headless genome dataset has no live view to navigate.');
    }
    const name = params.name || params.geneName || params.gene;
    const hits = this._matchGenes(dataset, name, {
      chromosome: params.chromosome,
      exactMatch: Boolean(params.exact_match),
      caseSensitive: Boolean(params.case_sensitive),
      includeLabel: true,
      maxResults: 1,
    });
    const hit = hits[0];
    if (!hit) {
      return { success: true, found: false, name, genes_found: 0, genes: [] };
    }
    const { feature, chromosome } = hit;
    const { qualifiers, ...coordinates } = feature;
    const gene = {
      chromosome,
      start: feature.start,
      end: feature.end,
      strand: feature.strand === -1 || feature.strand === '-' ? '-' : '+',
      name: firstQualifier(qualifiers, 'gene') || hit.matchedValue || null,
      locus_tag: firstQualifier(qualifiers, 'locus_tag'),
      product: firstQualifier(qualifiers, 'product'),
    };
    return {
      success: true,
      found: true,
      ...(hit.matchedField && { matchedField: hit.matchedField, matchedValue: hit.matchedValue }),
      chromosome,
      feature: params.include_annotations === false ? coordinates : feature,
      genes_found: 1,
      genes: [gene],
    };
  }

  _searchGeneByName(dataset, params) {
    const name = params.name || params.geneName || params.query;
    const maxResults = resultLimit(params, 20);
    const hits = this._matchGenes(dataset, name, {
      chromosome: params.chromosome,
      exactMatch: Boolean(params.exact_match),
      caseSensitive: Boolean(params.case_sensitive),
      includeProduct: true,
      maxResults: maxResults + 1,
    });
    const genes = hits.slice(0, maxResults).map(({ chromosome, feature }) => ({
      chromosome,
      type: feature.type,
      start: feature.start,
      end: feature.end,
      strand: feature.strand === -1 || feature.strand === '-' ? '-' : '+',
      gene: firstQualifier(feature.qualifiers, 'gene'),
      locus_tag: firstQualifier(feature.qualifiers, 'locus_tag'),
      product: firstQualifier(feature.qualifiers, 'product'),
    }));
    return {
      success: true,
      query: name,
      truncated: hits.length > maxResults,
      count: genes.length,
      genes,
    };
  }

  _getGeneDetails(dataset, params) {
    const name = params.geneName || params.name || params.locus_tag || params.gene;
    const hits = this._matchGenes(dataset, name, {
      chromosome: params.chromosome,
      exactMatch: false,
      caseSensitive: false,
      maxResults: 1,
    });
    const hit = hits[0];
    if (!hit) {
      return { success: true, found: false, name };
    }
    const { chromosome, feature } = hit;
    return {
      success: true,
      found: true,
      chromosome,
      type: feature.type,
      start: feature.start,
      end: feature.end,
      length: feature.end - feature.start + 1,
      ...(feature.genbankLocalSegments && { location: feature.location, localSegments: feature.genbankLocalSegments }),
      strand: feature.strand === -1 || feature.strand === '-' ? '-' : '+',
      qualifiers: { ...feature.qualifiers },
    };
  }

  _getNearbyFeatures(dataset, params) {
    const chromosome = this._resolveChromosome(dataset, params.chromosome || params.chr || params.contig);
    const center =
      params.position !== undefined ? Number(params.position) : params.start !== undefined ? Number(params.start) : NaN;
    if (!Number.isFinite(center)) {
      throw new Error('get_nearby_features requires a numeric "position" (or "start") coordinate.');
    }
    const distance = Number(params.distance ?? 5000);
    if (
      !Number.isSafeInteger(center) ||
      center < 1 ||
      !Number.isSafeInteger(distance) ||
      distance < 0 ||
      (params.end !== undefined && (!Number.isSafeInteger(Number(params.end)) || Number(params.end) < center))
    ) {
      throw new Error('Invalid headless proximity range');
    }
    const rangeStart = Math.max(1, center - distance);
    const rangeEnd = (params.end !== undefined ? Number(params.end) : center) + distance;
    const maxResults = resultLimit(params);

    const features = [];
    for (const feature of dataset.data.annotations[chromosome] || []) {
      const spans = feature.genbankLocalSegments || feature.segments || [feature];
      if (spans.some(span => span.end >= rangeStart && span.start <= rangeEnd)) {
        features.push({
          type: feature.type,
          start: feature.start,
          end: feature.end,
          strand: feature.strand,
          gene: firstQualifier(feature.qualifiers, 'gene'),
          locus_tag: firstQualifier(feature.qualifiers, 'locus_tag'),
          product: firstQualifier(feature.qualifiers, 'product'),
        });
        if (features.length > maxResults) break;
      }
    }
    return {
      success: true,
      chromosome,
      rangeStart,
      rangeEnd,
      count: Math.min(maxResults, features.length),
      truncated: features.length > maxResults,
      features: features.slice(0, maxResults),
    };
  }

  _searchSequenceMotif(dataset, params) {
    const motif = String(params.motif || params.pattern || params.sequence || '').trim();
    const both = params.both_strands ?? params.bothStrands;
    const strand = params.strand ?? (both === false ? '+' : 'both');
    if (
      !['+', '-', 'both'].includes(strand) ||
      (both !== undefined && (typeof both !== 'boolean' || strand !== (both ? 'both' : '+'))) ||
      (params.max_mismatches ?? params.maxMismatches ?? 0) !== 0 ||
      params.case_sensitive ||
      params.caseSensitive
    ) {
      throw new Error('Unsupported or conflicting headless search options. Open the file in a tab for this request.');
    }
    const regex = iupacToRegExp(motif);
    const rcMotif = strand === '+' ? null : reverseComplement(motif.toUpperCase());
    const rcRegex = rcMotif && (strand === '-' || rcMotif !== motif.toUpperCase()) ? iupacToRegExp(rcMotif) : null;
    const maxResults = resultLimit(params);

    const bounded = params.start !== undefined || params.end !== undefined;
    const chromosomes =
      params.chromosome || bounded ? [this._resolveChromosome(dataset, params.chromosome)] : dataset.data.chromosomes;
    const matches = [];
    const patterns = [];
    if (strand !== '-') patterns.push([regex, '+']);
    if (rcRegex) patterns.push([rcRegex, '-']);
    search: for (const chromosome of chromosomes) {
      const full = dataset.data.sequences[chromosome];
      const start = params.start ?? 1;
      const end = params.end ?? full.length;
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start || end > full.length) {
        throw new Error('Invalid headless search range');
      }
      const region = full.slice(start - 1, end);
      for (const [pattern, direction] of patterns) {
        pattern.lastIndex = 0;
        let m;
        while ((m = pattern.exec(region)) !== null) {
          matches.push({
            chromosome,
            start: start + m.index,
            end: start + m.index + m[0].length - 1,
            strand: direction,
            matched: m[0],
          });
          if (matches.length > maxResults) break search;
          pattern.lastIndex = m.index + 1;
        }
      }
    }
    return {
      success: true,
      motif: motif.toUpperCase(),
      count: Math.min(matches.length, maxResults),
      truncated: matches.length > maxResults,
      matches: matches.slice(0, maxResults),
    };
  }
}

module.exports = {
  HeadlessGenomeService,
  SUPPORTED_HEADLESS_TOOLS,
  DEFAULT_MAX_DATASETS,
  DEFAULT_MAX_TOTAL_BYTES,
  MAX_SEQUENCE_SLICE_BP,
};

'use strict';
// @ts-check

/**
 * Main-process Comparative Genome Analysis Service.
 *
 * Aggregates overview statistics, gene presence/absence matrices, and motif counts
 * across any mix of live genome tabs, headless background datasets, and saved
 * read-only summaries in a single structured call with full provenance.
 */

const MAX_COMPARE_GENES = 25;
const MAX_COMPARE_MOTIFS = 10;

function unwrapGatewayResult(entry) {
  const outer = entry?.result;
  if (!outer || typeof outer !== 'object') return outer;
  // HeadlessGenomeService and GenomeSummary wrap `{ success, result, executedVia }`,
  // while live renderer replies may be either direct or wrapped.
  if (outer.result && typeof outer.result === 'object' && !Array.isArray(outer.result)) {
    return outer.result;
  }
  return outer;
}

function classifySourceType(windowId, payload) {
  if (payload?.savedSummary || String(windowId || '').startsWith('summary_')) return 'saved-summary';
  if (payload?.headlessGenome || String(windowId || '').startsWith('headless_')) return 'headless';
  return 'live-tab';
}

function computeWeightedGcPercent(genomeInfo) {
  const stats = genomeInfo?.statistics?.chromosomeStats;
  if (!stats || typeof stats !== 'object') return null;
  let totalLen = 0;
  let weightedGc = 0;
  for (const row of Object.values(stats)) {
    if (!row || !Number.isFinite(row.length) || row.length <= 0 || !Number.isFinite(row.gcPercent)) continue;
    totalLen += row.length;
    weightedGc += row.length * row.gcPercent;
  }
  if (totalLen <= 0) return null;
  return Math.round((weightedGc / totalLen) * 100) / 100;
}

function summarizeNumericSeries(values) {
  const valid = values.filter(v => Number.isFinite(v));
  if (valid.length === 0) return null;
  let min = valid[0];
  let max = valid[0];
  let sum = 0;
  for (const v of valid) {
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
  }
  return {
    min,
    max,
    mean: Math.round((sum / valid.length) * 100) / 100,
  };
}

function normalizeStringList(input, maxItems, label) {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) {
    throw new Error(`Parameter "${label}" must be an array of strings.`);
  }
  const seen = new Set();
  const out = [];
  for (const raw of input) {
    const val = String(raw || '').trim();
    if (!val) continue;
    const key = val.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(val);
    if (out.length > maxItems) {
      throw new Error(`Parameter "${label}" supports at most ${maxItems} items per comparison.`);
    }
  }
  return out;
}

function isUnsupportedError(errorMessage) {
  return /Saved summaries support only|Headless genome datasets are read-only|not supported/i.test(
    String(errorMessage || '')
  );
}

/**
 * Run a structured comparative analysis across scoped genome targets.
 *
 * @param {{
 *   toolGateway: any,
 *   windowIds: string[],
 *   genes?: string[],
 *   motifs?: string[],
 *   exactMatch?: boolean,
 *   summaries?: Map<string, any>,
 *   expectedLoads?: Map<string, string|null>,
 *   timeoutMs?: number,
 *   signal?: AbortSignal,
 *   executionContext?: object,
 * }} options
 */
async function compareGenomes({
  toolGateway,
  windowIds,
  genes = [],
  motifs = [],
  exactMatch = false,
  summaries,
  expectedLoads,
  targetMetadata = null,
  timeoutMs = 60000,
  signal,
  executionContext = {},
}) {
  if (!toolGateway) {
    throw new Error('ToolGateway is not available.');
  }
  if (!Array.isArray(windowIds) || windowIds.length === 0) {
    throw new Error('At least one target genome windowId is required for compare_genomes.');
  }

  const geneList = normalizeStringList(genes, MAX_COMPARE_GENES, 'genes');
  const motifList = normalizeStringList(motifs, MAX_COMPARE_MOTIFS, 'motifs');

  const baseFanout = {
    windowIds,
    summaries,
    expectedLoads,
    timeoutMs,
    signal,
    executionContext: { ...executionContext, mutating: false },
  };

  // 1. Overview & metrics across every target in scope
  const infoReply = await toolGateway.executeOnWindows({
    ...baseFanout,
    toolName: 'get_genome_info',
    parameters: { include_statistics: true, include_annotations: true, include_chromosomes: true },
  });

  if (!infoReply?.success) {
    return {
      success: false,
      error: infoReply?.error || 'Could not collect genome overview for comparison.',
    };
  }

  const genomes = [];
  const genomeNameById = new Map();

  for (const row of infoReply.results || []) {
    const payload = row.success ? unwrapGatewayResult(row) : null;
    const info = payload?.genomeInfo || null;
    const sourceType = classifySourceType(row.windowId, payload);
    const genomeName = row.genomeName || info?.name || row.windowId;
    const meta = targetMetadata?.get?.(row.windowId) || null;
    genomeNameById.set(row.windowId, genomeName);

    if (!row.success || !info) {
      genomes.push({
        windowId: row.windowId,
        genomeName,
        ...(meta?.genomeId ? { genomeId: meta.genomeId } : {}),
        ...(meta?.sourceSha256 ? { sourceSha256: meta.sourceSha256 } : {}),
        sourceType,
        success: false,
        error: row.error || 'Genome overview unavailable',
      });
      continue;
    }

    const featureCounts = info.annotations?.featureCounts || {};
    const gcPercent = computeWeightedGcPercent(info);
    genomes.push({
      windowId: row.windowId,
      genomeName,
      ...(meta?.genomeId ? { genomeId: meta.genomeId } : {}),
      ...(meta?.sourceSha256 ? { sourceSha256: meta.sourceSha256 } : {}),
      sourceType,
      ...(payload?.capturedAt ? { capturedAt: payload.capturedAt } : {}),
      ...(payload?.loadedAt ? { loadedAt: payload.loadedAt } : {}),
      success: true,
      length: Number(info.length || 0),
      chromosomeCount: Array.isArray(info.chromosomes) ? info.chromosomes.length : 0,
      gcPercent,
      totalFeatures: Number(info.annotations?.totalFeatures || 0),
      cdsCount: Number(featureCounts.CDS || 0),
      geneCount: Number(featureCounts.gene || 0),
      tRNACount: Number(featureCounts.tRNA || 0),
      rRNACount: Number(featureCounts.rRNA || 0),
      featureCounts,
    });
  }

  const okGenomes = genomes.filter(g => g.success);
  const summary = {
    comparedCount: okGenomes.length,
    failedCount: genomes.length - okGenomes.length,
    sourceBreakdown: {
      liveTabs: genomes.filter(g => g.sourceType === 'live-tab').length,
      headless: genomes.filter(g => g.sourceType === 'headless').length,
      savedSummaries: genomes.filter(g => g.sourceType === 'saved-summary').length,
    },
    length: summarizeNumericSeries(okGenomes.map(g => g.length)),
    gcPercent: summarizeNumericSeries(okGenomes.map(g => g.gcPercent)),
    totalFeatures: summarizeNumericSeries(okGenomes.map(g => g.totalFeatures)),
    cdsCount: summarizeNumericSeries(okGenomes.map(g => g.cdsCount)),
  };

  // 2. Optional gene presence / absence matrix
  let geneMatrix = null;
  if (geneList.length > 0) {
    geneMatrix = [];
    for (const gene of geneList) {
      signal?.throwIfAborted();
      const reply = await toolGateway.executeOnWindows({
        ...baseFanout,
        toolName: 'find_gene_by_name',
        parameters: { name: gene, exact_match: Boolean(exactMatch), navigate_to_gene: false },
      });
      const byGenome = Object.create(null);
      let presentCount = 0;
      let absentCount = 0;
      let unsupportedCount = 0;
      let errorCount = 0;

      for (const row of reply?.results || []) {
        const genomeName = genomeNameById.get(row.windowId) || row.genomeName || row.windowId;
        if (!row.success) {
          if (isUnsupportedError(row.error)) {
            unsupportedCount++;
            byGenome[row.windowId] = { genomeName, status: 'unsupported', error: row.error };
          } else {
            errorCount++;
            byGenome[row.windowId] = { genomeName, status: 'error', error: row.error };
          }
          continue;
        }
        const payload = unwrapGatewayResult(row);
        const found = Boolean(payload?.found || payload?.genes_found > 0);
        if (found) {
          presentCount++;
          const hit = Array.isArray(payload.genes) ? payload.genes[0] : null;
          byGenome[row.windowId] = {
            genomeName,
            status: 'present',
            chromosome: hit?.chromosome || payload.chromosome || null,
            start: hit?.start ?? null,
            end: hit?.end ?? null,
            strand: hit?.strand || null,
            name: hit?.name || null,
            locus_tag: hit?.locus_tag || null,
            product: hit?.product || null,
          };
        } else {
          absentCount++;
          byGenome[row.windowId] = { genomeName, status: 'absent' };
        }
      }

      const evaluated = presentCount + absentCount;
      geneMatrix.push({
        gene,
        presentCount,
        absentCount,
        unsupportedCount,
        errorCount,
        core: evaluated > 0 && presentCount === evaluated && errorCount === 0,
        byGenome,
      });
    }
  }

  // 3. Optional sequence motif counts across targets
  let motifMatrix = null;
  if (motifList.length > 0) {
    motifMatrix = [];
    for (const motif of motifList) {
      signal?.throwIfAborted();
      const reply = await toolGateway.executeOnWindows({
        ...baseFanout,
        toolName: 'search_sequence_motif',
        parameters: { motif, both_strands: true },
      });
      const byGenome = Object.create(null);
      for (const row of reply?.results || []) {
        const genomeName = genomeNameById.get(row.windowId) || row.genomeName || row.windowId;
        if (!row.success) {
          byGenome[row.windowId] = {
            genomeName,
            status: isUnsupportedError(row.error) ? 'unsupported' : 'error',
            error: row.error,
          };
          continue;
        }
        const payload = unwrapGatewayResult(row);
        const count = Number(payload?.count ?? payload?.matches?.length ?? 0);
        byGenome[row.windowId] = {
          genomeName,
          status: 'ok',
          count,
          truncated: Boolean(payload?.truncated),
        };
      }
      motifMatrix.push({ motif: motif.toUpperCase(), byGenome });
    }
  }

  return {
    success: true,
    comparedAt: new Date().toISOString(),
    summary,
    genomes,
    ...(geneMatrix ? { geneMatrix } : {}),
    ...(motifMatrix ? { motifMatrix } : {}),
  };
}

module.exports = {
  compareGenomes,
  computeWeightedGcPercent,
  MAX_COMPARE_GENES,
  MAX_COMPARE_MOTIFS,
};

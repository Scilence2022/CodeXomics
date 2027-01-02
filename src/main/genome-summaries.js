'use strict';

const { randomUUID } = require('node:crypto');

// A conversation can retain bounded, read-only observations without a live
// renderer, file capability, sequence, annotation body or display state.
const MAX_SUMMARIES = 8;
const MAX_BYTES = 256 * 1024;

function normalizeSummary(input) {
  const { windowId, genomeId, sourceSha256, genomeName, capturedAt, info } = input || {};
  if (
    typeof windowId !== 'string' ||
    !/^summary_[a-f0-9-]{36}$/.test(windowId) ||
    typeof genomeId !== 'string' ||
    !/^source_[a-f0-9]{64}$/.test(genomeId) ||
    typeof sourceSha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(sourceSha256) ||
    typeof genomeName !== 'string' ||
    !genomeName ||
    typeof capturedAt !== 'string' ||
    !Number.isFinite(Date.parse(capturedAt)) ||
    !Array.isArray(info?.chromosomes) ||
    !info.chromosomes.length ||
    !Number.isSafeInteger(info.annotations?.totalFeatures) ||
    info.annotations.totalFeatures < 0 ||
    !info.annotations.featureCounts
  ) {
    return null;
  }
  const chromosomeStats = Object.create(null);
  let length = 0;
  for (const name of info.chromosomes) {
    const row = info.statistics?.chromosomeStats?.[name];
    if (
      typeof name !== 'string' ||
      !Number.isSafeInteger(row?.length) ||
      row.length < 0 ||
      !Number.isFinite(row.gcPercent) ||
      row.gcPercent < 0 ||
      row.gcPercent > 100
    ) {
      return null;
    }
    chromosomeStats[name] = { length: row.length, gcPercent: row.gcPercent };
    length += row.length;
  }
  const featureCounts = Object.create(null);
  for (const [name, count] of Object.entries(info.annotations.featureCounts)) {
    if (!Number.isSafeInteger(count) || count < 0) return null;
    featureCounts[name] = count;
  }
  const summary = {
    windowId,
    genomeId,
    sourceSha256,
    genomeName,
    capturedAt,
    info: {
      name: genomeName,
      length,
      chromosomes: [...info.chromosomes],
      statistics: { chromosomeStats },
      annotations: {
        hasData: Boolean(info.annotations.hasData),
        totalFeatures: info.annotations.totalFeatures,
        featureCounts,
      },
    },
  };
  return Buffer.byteLength(JSON.stringify(summary)) <= MAX_BYTES ? summary : null;
}

function normalizeSummaries(inputs) {
  const summaries = new Map();
  for (const input of Array.isArray(inputs) ? inputs.slice(0, MAX_SUMMARIES) : []) {
    const summary = normalizeSummary(input);
    if (summary) summaries.set(summary.windowId, summary);
  }
  return summaries;
}

async function captureSummary(gateway, registry, target) {
  const entry = registry.get(target?.windowId);
  if (
    !entry?.loadId ||
    !entry.genomeId ||
    entry.genomeId !== target.genomeId ||
    entry.sourceSha256 !== target.sourceSha256
  ) {
    throw new Error('Genome changed. Refresh the active tab and try again.');
  }
  const { loadId, genomeName, genomeId, sourceSha256 } = entry;
  const reply = await gateway.execute({
    windowId: target.windowId,
    toolName: 'get_genome_info',
    parameters: { include_statistics: true, include_annotations: true, include_chromosomes: true },
    executionContext: { source: 'workspace-chat', expectedGenomeLoadId: loadId, mutating: false },
    timeoutMs: 15000,
  });
  if (registry.get(target.windowId)?.loadId !== loadId) throw new Error('Genome changed while saving the summary.');
  const info = reply?.result ?? reply;
  if (reply?.success === false || info?.success === false) throw new Error(info?.error || 'Genome unavailable.');
  const summary = normalizeSummary({
    windowId: 'summary_' + randomUUID(),
    genomeId,
    sourceSha256,
    genomeName,
    capturedAt: new Date().toISOString(),
    info: info?.genomeInfo,
  });
  if (!summary) throw new Error('Genome summary incomplete or larger than 256 KiB.');
  return summary;
}

function querySummary(summary, toolName, parameters = {}) {
  const { genomeName, capturedAt, info } = summary;
  if (
    parameters.expected_genome &&
    String(parameters.expected_genome).trim().toLowerCase() !== genomeName.toLowerCase()
  ) {
    throw Object.assign(new Error('Genome mismatch for saved summary.'), {
      errorCode: 'GENOME_MISMATCH',
      sideEffectsOccurred: false,
    });
  }
  if (parameters.targetViewId !== undefined) throw new Error('A saved summary has no live view.');
  const provenance = { savedSummary: true, capturedAt, genomeName };
  let result;
  switch (toolName) {
    case 'get_genome_info': {
      const genomeInfo = { ...info };
      if (parameters.include_statistics === false) delete genomeInfo.statistics;
      if (parameters.include_annotations === false) delete genomeInfo.annotations;
      if (parameters.include_chromosomes === false) delete genomeInfo.chromosomes;
      result = { success: true, genomeInfo };
      break;
    }
    case 'get_chromosome_list':
      result = {
        chromosomes: info.chromosomes.map(name => ({
          name,
          length: info.statistics.chromosomeStats[name].length,
          isSelected: false,
        })),
        count: info.chromosomes.length,
        currentChromosome: null,
      };
      break;
    case 'get_current_state':
      result = {
        availableChromosomes: info.chromosomes,
        availableChromosomeCount: info.chromosomes.length,
        sequenceLength: info.length,
        annotationsCount: info.annotations.totalFeatures,
        currentChromosome: null,
        currentPosition: null,
      };
      break;
    default:
      throw new Error(
        'Saved summaries support only get_genome_info, get_chromosome_list and get_current_state. Open the genome tab for other tools.'
      );
  }
  return { success: true, result: { ...result, ...provenance }, executedVia: 'GenomeSummary' };
}

module.exports = { captureSummary, normalizeSummaries, querySummary };

'use strict';
// @ts-check

const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');

const DEFAULT_MAX_RUNS = 100;
const DEFAULT_MAX_RUN_BYTES = 512 * 1024; // 512 KiB per archived comparison
const STORE_SCHEMA_VERSION = 1;

function canonicalizeForHash(record) {
  return JSON.stringify({
    kind: record.kind,
    parameters: record.parameters,
    inputs: record.inputs,
    summary: record.summary,
    genomes: record.genomes,
    geneMatrix: record.geneMatrix || null,
    motifMatrix: record.motifMatrix || null,
  });
}

function computeRunSha256(record) {
  return createHash('sha256').update(canonicalizeForHash(record)).digest('hex');
}

function normalizeProjectIds(projectIds) {
  if (!Array.isArray(projectIds)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of projectIds) {
    const id = typeof raw === 'string' ? raw.trim() : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function normalizeInputs(inputs) {
  if (!Array.isArray(inputs)) return [];
  return inputs.map(item => ({
    windowId: String(item?.windowId || ''),
    genomeName: String(item?.genomeName || ''),
    genomeId: typeof item?.genomeId === 'string' ? item.genomeId : null,
    sourceSha256: typeof item?.sourceSha256 === 'string' ? item.sourceSha256 : null,
    sourceType: String(item?.sourceType || 'live-tab'),
    ...(item?.capturedAt ? { capturedAt: String(item.capturedAt) } : {}),
    ...(item?.loadedAt ? { loadedAt: String(item.loadedAt) } : {}),
  }));
}

// Keep imported names, annotations, and errors on one line and render them
// as text, even when used in a GitHub-flavored Markdown table.
function markdownText(value) {
  return String(value ?? '')
    .replace(/[\r\n\u2028\u2029]+/g, ' ')
    .replace(/[&<>|\\`*_~[\]!]/g, ch => `&#${ch.charCodeAt(0)};`);
}

function tableRow(values) {
  return `| ${values.map(markdownText).join(' | ')} |`;
}

function formatRunMarkdown(run) {
  const lines = [
    `# Comparative Genome Analysis Report`,
    '',
    `- **Run ID**: \`${run.runId}\``,
    `- **Created**: ${run.createdAt}`,
    `- **Integrity SHA-256**: \`${run.sha256}\``,
    `- **Genomes Compared**: ${run.summary?.comparedCount ?? 0} (${run.summary?.failedCount ?? 0} failed)`,
    '',
    '## Genome Overview',
    '',
    '| Genome | Source | Length (bp) | Chromosomes | GC % | Features | CDS |',
    '|---|---|---:|---:|---:|---:|---:|',
  ];

  for (const g of run.genomes || []) {
    if (!g.success) {
      lines.push(tableRow([g.genomeName, g.sourceType, `Error: ${g.error || 'failed'}`, '-', '-', '-', '-']));
      continue;
    }
    lines.push(
      tableRow([
        g.genomeName,
        g.sourceType,
        g.length,
        g.chromosomeCount,
        g.gcPercent ?? 'N/A',
        g.totalFeatures,
        g.cdsCount,
      ])
    );
  }

  if (Array.isArray(run.geneMatrix) && run.geneMatrix.length > 0) {
    const headers = (run.genomes || []).map(g => g.genomeName);
    lines.push('', '## Gene Presence / Absence Matrix', '');
    lines.push(tableRow(['Gene', 'Core', ...headers]));
    lines.push(`|---|---|${headers.map(() => '---').join('|')}|`);
    for (const row of run.geneMatrix) {
      const cells = (run.genomes || []).map(g => {
        const cell = row.byGenome?.[g.windowId];
        if (!cell) return '-';
        if (cell.status === 'present') return cell.locus_tag ? `Present (${cell.locus_tag})` : 'Present';
        if (cell.status === 'absent') return 'Absent';
        if (cell.status === 'unsupported') return 'N/A';
        return 'Error';
      });
      lines.push(tableRow([row.gene, row.core ? 'Yes' : 'No', ...cells]));
    }
  }

  if (Array.isArray(run.motifMatrix) && run.motifMatrix.length > 0) {
    const headers = (run.genomes || []).map(g => g.genomeName);
    lines.push('', '## Motif Occurrence Counts', '');
    lines.push(tableRow(['Motif', ...headers]));
    lines.push(`|---|${headers.map(() => '---:').join('|')}|`);
    for (const row of run.motifMatrix) {
      const cells = (run.genomes || []).map(g => {
        const cell = row.byGenome?.[g.windowId];
        if (!cell) return '-';
        if (cell.status === 'ok') return cell.truncated ? `${cell.count}+` : String(cell.count);
        if (cell.status === 'unsupported') return 'N/A';
        return 'Error';
      });
      const motif = String(row.motif ?? '');
      const label = /^[A-Za-z0-9]+$/.test(motif) ? `\`${motif}\`` : markdownText(motif);
      lines.push(`| ${[label, ...cells.map(markdownText)].join(' | ')} |`);
    }
  }

  if (Array.isArray(run.inputs) && run.inputs.length > 0) {
    lines.push('', '## Input Provenance', '');
    for (const inp of run.inputs) {
      const parts = [inp.genomeName, `type=${inp.sourceType}`];
      if (inp.genomeId) parts.push(`genomeId=${inp.genomeId}`);
      if (inp.sourceSha256) parts.push(`sha256=${inp.sourceSha256}`);
      if (inp.capturedAt) parts.push(`capturedAt=${inp.capturedAt}`);
      if (inp.loadedAt) parts.push(`loadedAt=${inp.loadedAt}`);
      lines.push(`- ${parts.map(markdownText).join(' · ')}`);
    }
  }

  lines.push('');
  return lines.join('\n');
}

class AnalysisRunStore {
  /**
   * @param {{ storageFilePath: string, maxRuns?: number, maxRunBytes?: number, readIndex?: import('./workspace-read-index').WorkspaceReadIndex | null }} options
   */
  constructor({ storageFilePath, maxRuns = DEFAULT_MAX_RUNS, maxRunBytes = DEFAULT_MAX_RUN_BYTES, readIndex = null }) {
    this.storageFilePath = storageFilePath;
    this.maxRuns = maxRuns;
    this.readIndex = readIndex;
    this.maxRunBytes = maxRunBytes;
    /** @type {Promise<any>} */
    this._writeQueue = Promise.resolve();
  }

  _enqueue(fn) {
    const next = this._writeQueue.then(fn, fn);
    this._writeQueue = next.catch(() => {});
    return next;
  }

  async _readAll() {
    try {
      const raw = await fs.readFile(this.storageFilePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed?.runs)) throw new Error('Invalid analysis history');
      return parsed.runs;
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  }

  async _writeAll(runs) {
    const dir = path.dirname(this.storageFilePath);
    await fs.mkdir(dir, { recursive: true });
    const tmpPath = `${this.storageFilePath}.${randomUUID()}.tmp`;
    const payload = JSON.stringify({ schemaVersion: STORE_SCHEMA_VERSION, runs }, null, 2);
    await fs.writeFile(tmpPath, payload, 'utf8');
    await fs.rename(tmpPath, this.storageFilePath);
    // Refresh after deletion or eviction even if the list view stays closed.
    this.readIndex?.query('runs', { limit: 0 }).catch(() => {});
  }

  toSummary(run) {
    return {
      runId: run.runId,
      kind: run.kind,
      createdAt: run.createdAt,
      conversationId: run.conversationId || null,
      projectIds: Array.isArray(run.projectIds) ? run.projectIds : [],
      genomeCount: Array.isArray(run.genomes) ? run.genomes.length : 0,
      genomeNames: (run.genomes || []).map(g => g.genomeName),
      geneCount: Array.isArray(run.geneMatrix) ? run.geneMatrix.length : 0,
      motifCount: Array.isArray(run.motifMatrix) ? run.motifMatrix.length : 0,
      sha256: run.sha256,
      summary: run.summary || null,
    };
  }

  async saveRun(input) {
    return this._enqueue(async () => {
      const record = {
        runId: `run_${randomUUID()}`,
        kind: String(input?.kind || 'compare_genomes'),
        createdAt: input?.createdAt || new Date().toISOString(),
        conversationId: typeof input?.conversationId === 'string' && input.conversationId ? input.conversationId : null,
        projectIds: normalizeProjectIds(input?.projectIds),
        parameters: {
          genes: Array.isArray(input?.parameters?.genes) ? [...input.parameters.genes] : [],
          motifs: Array.isArray(input?.parameters?.motifs) ? [...input.parameters.motifs] : [],
          exactMatch: Boolean(input?.parameters?.exactMatch),
        },
        inputs: normalizeInputs(input?.inputs),
        summary: input?.summary || null,
        genomes: Array.isArray(input?.genomes) ? input.genomes : [],
        ...(Array.isArray(input?.geneMatrix) ? { geneMatrix: input.geneMatrix } : {}),
        ...(Array.isArray(input?.motifMatrix) ? { motifMatrix: input.motifMatrix } : {}),
      };
      record.sha256 = computeRunSha256(record);

      const byteSize = Buffer.byteLength(JSON.stringify(record), 'utf8');
      if (byteSize > this.maxRunBytes) {
        throw new Error(
          `Analysis run exceeds the ${Math.round(this.maxRunBytes / 1024)} KiB archive limit (${Math.round(byteSize / 1024)} KiB).`
        );
      }

      const runs = await this._readAll();
      runs.unshift(record);
      if (runs.length > this.maxRuns) {
        runs.length = this.maxRuns;
      }
      await this._writeAll(runs);
      return record;
    });
  }

  async listRuns({ conversationId = null, projectId = null, limit = 50 } = {}) {
    await this._writeQueue;
    const capped = Math.trunc(Math.max(1, Math.min(this.maxRuns, Number(limit) || 50)));
    if (
      this.readIndex &&
      (!projectId || typeof projectId === 'string') &&
      (!conversationId || typeof conversationId === 'string')
    ) {
      const summaries = await this.readIndex.query('runs', { projectId, conversationId, limit: capped });
      if (summaries) return summaries;
    }
    let runs = await this._readAll();
    if (conversationId) {
      runs = runs.filter(r => r.conversationId === conversationId);
    }
    if (projectId) {
      runs = runs.filter(r => Array.isArray(r.projectIds) && r.projectIds.includes(projectId));
    }
    return runs.slice(0, capped).map(r => this.toSummary(r));
  }

  // Bypass the optional read index. Both the summary and its input evidence
  // must come from the same persisted snapshot, including during a concurrent save.
  async projectHandoffSummaries(projectId) {
    await this._writeQueue;
    const runs = await this._readAll();
    const seen = new Set();
    const summaries = [];
    for (const run of runs) {
      if (typeof run?.runId !== 'string' || !run.runId || seen.has(run.runId) || !Array.isArray(run.projectIds)) {
        throw new Error('Invalid analysis history entry');
      }
      seen.add(run.runId);
      if (!run.projectIds.includes(projectId)) continue;
      if (run.inputs != null && !Array.isArray(run.inputs)) throw new Error('Invalid analysis inputs');
      summaries.push({ ...this.toSummary(run), inputs: this.provenanceInputs(run) });
    }
    return summaries;
  }

  provenanceInputs(run) {
    return (Array.isArray(run.inputs) ? run.inputs : []).map(item => ({
      genomeId: typeof item?.genomeId === 'string' ? item.genomeId : null,
      sourceSha256: typeof item?.sourceSha256 === 'string' ? item.sourceSha256 : null,
    }));
  }

  async listRunProvenance({ projectId = null, limit = this.maxRuns, includeRecordEvidence = false } = {}) {
    await this._writeQueue;
    const capped = Math.trunc(Math.max(1, Math.min(this.maxRuns, Number(limit) || this.maxRuns)));
    let runs = await this._readAll();
    if (projectId) {
      runs = runs.filter(r => Array.isArray(r.projectIds) && r.projectIds.includes(projectId));
    }
    return runs.slice(0, capped).map(r => ({
      runId: r.runId,
      projectIds: Array.isArray(r.projectIds) ? [...r.projectIds] : [],
      ...(includeRecordEvidence
        ? { conversationId: r.conversationId || null, createdAt: r.createdAt || null, sha256: r.sha256 || null }
        : {}),
      inputs: this.provenanceInputs(r),
    }));
  }

  async getRun(runId) {
    if (typeof runId !== 'string' || !runId) return null;
    await this._writeQueue;
    const runs = await this._readAll();
    const run = runs.find(r => r.runId === runId);
    if (!run) return null;
    const expectedSha = computeRunSha256(run);
    return {
      ...run,
      integrityValid: expectedSha === run.sha256,
    };
  }

  async deleteRun(runId) {
    if (typeof runId !== 'string' || !runId) return { deleted: false };
    return this._enqueue(async () => {
      const runs = await this._readAll();
      const next = runs.filter(r => r.runId !== runId);
      if (next.length === runs.length) return { deleted: false };
      await this._writeAll(next);
      return { deleted: true, runId };
    });
  }
}

module.exports = {
  AnalysisRunStore,
  computeRunSha256,
  formatRunMarkdown,
  DEFAULT_MAX_RUNS,
  DEFAULT_MAX_RUN_BYTES,
};

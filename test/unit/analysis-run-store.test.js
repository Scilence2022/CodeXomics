import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { marked } from 'marked';
import { JSDOM } from 'jsdom';
import { AnalysisRunStore, formatRunMarkdown } from '../../src/main/analysis-run-store';

const tempDirs = [];

async function makeStore(options = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'codexomics-runs-'));
  tempDirs.push(dir);
  const storageFilePath = path.join(dir, 'workspace-analysis-runs.json');
  return { dir, storageFilePath, store: new AnalysisRunStore({ storageFilePath, ...options }) };
}

afterEach(async () => {
  while (tempDirs.length) {
    await fs.rm(tempDirs.pop(), { recursive: true, force: true });
  }
});

const SAMPLE_RUN = {
  kind: 'compare_genomes',
  conversationId: 'ws_chat_1',
  projectIds: ['proj_alpha', 'proj_beta'],
  parameters: { genes: ['dnaA', 'lacZ'], motifs: ['GGCC'], exactMatch: false },
  inputs: [
    {
      windowId: 'win_1',
      genomeName: 'strainA.gbk',
      genomeId: 'source_' + 'a'.repeat(64),
      sourceSha256: '1'.repeat(64),
      sourceType: 'live-tab',
    },
    {
      windowId: 'headless_1',
      genomeName: 'strainB.gbk',
      genomeId: 'source_' + 'b'.repeat(64),
      sourceSha256: '2'.repeat(64),
      sourceType: 'headless',
    },
  ],
  summary: {
    comparedCount: 2,
    failedCount: 0,
    sourceBreakdown: { liveTabs: 1, headless: 1, savedSummaries: 0 },
    length: { min: 24, max: 40, mean: 32 },
    gcPercent: { min: 50, max: 55, mean: 52.5 },
    totalFeatures: { min: 1, max: 2, mean: 1.5 },
    cdsCount: { min: 1, max: 2, mean: 1.5 },
  },
  genomes: [
    {
      windowId: 'win_1',
      genomeName: 'strainA.gbk',
      sourceType: 'live-tab',
      success: true,
      length: 40,
      chromosomeCount: 1,
      gcPercent: 55,
      totalFeatures: 2,
      cdsCount: 2,
    },
    {
      windowId: 'headless_1',
      genomeName: 'strainB.gbk',
      sourceType: 'headless',
      success: true,
      length: 24,
      chromosomeCount: 1,
      gcPercent: 50,
      totalFeatures: 1,
      cdsCount: 1,
    },
  ],
  geneMatrix: [
    {
      gene: 'dnaA',
      core: true,
      presentCount: 2,
      absentCount: 0,
      byGenome: {
        win_1: { genomeName: 'strainA.gbk', status: 'present', locus_tag: 'A_0001' },
        headless_1: { genomeName: 'strainB.gbk', status: 'present', locus_tag: 'B_0001' },
      },
    },
    {
      gene: 'lacZ',
      core: false,
      presentCount: 1,
      absentCount: 1,
      byGenome: {
        win_1: { genomeName: 'strainA.gbk', status: 'present', locus_tag: 'A_0002' },
        headless_1: { genomeName: 'strainB.gbk', status: 'absent' },
      },
    },
  ],
  motifMatrix: [
    {
      motif: 'GGCC',
      byGenome: {
        win_1: { genomeName: 'strainA.gbk', status: 'ok', count: 3, truncated: false },
        headless_1: { genomeName: 'strainB.gbk', status: 'ok', count: 1, truncated: false },
      },
    },
  ],
};

describe('AnalysisRunStore', () => {
  it('persists, filters, verifies SHA-256 integrity, and detects tampering across restarts', async () => {
    const { storageFilePath, store } = await makeStore();
    const saved = await store.saveRun(SAMPLE_RUN);
    expect(saved.runId).toMatch(/^run_[a-f0-9-]{36}$/);
    expect(saved.sha256).toMatch(/^[a-f0-9]{64}$/);

    // Fresh store instance reads persisted runs
    const reloaded = new AnalysisRunStore({ storageFilePath });
    const all = await reloaded.listRuns();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({
      runId: saved.runId,
      genomeCount: 2,
      geneCount: 2,
      motifCount: 1,
      sha256: saved.sha256,
    });

    expect(await reloaded.listRuns({ projectId: 'proj_alpha' })).toHaveLength(1);
    expect(await reloaded.listRuns({ projectId: 'proj_missing' })).toHaveLength(0);
    expect(await reloaded.listRuns({ conversationId: 'ws_chat_1' })).toHaveLength(1);

    const fetched = await reloaded.getRun(saved.runId);
    expect(fetched.integrityValid).toBe(true);

    // Tamper with persisted JSON on disk -> integrityValid becomes false
    const raw = JSON.parse(await fs.readFile(storageFilePath, 'utf8'));
    raw.runs[0].genomes[0].length = 999999;
    await fs.writeFile(storageFilePath, JSON.stringify(raw), 'utf8');
    const tampered = await reloaded.getRun(saved.runId);
    expect(tampered.integrityValid).toBe(false);

    expect(await reloaded.deleteRun(saved.runId)).toEqual({ deleted: true, runId: saved.runId });
    expect(await reloaded.listRuns()).toEqual([]);
  });

  it('enforces maxRuns FIFO eviction and maxRunBytes limit', async () => {
    const { store } = await makeStore({ maxRuns: 2, maxRunBytes: 4096 });
    const r1 = await store.saveRun({ ...SAMPLE_RUN, conversationId: 'c1' });
    const r2 = await store.saveRun({ ...SAMPLE_RUN, conversationId: 'c2' });
    const r3 = await store.saveRun({ ...SAMPLE_RUN, conversationId: 'c3' });

    const remaining = await store.listRuns();
    expect(remaining.map(r => r.runId)).toEqual([r3.runId, r2.runId]);
    expect(await store.getRun(r1.runId)).toBeNull();

    await expect(
      store.saveRun({
        ...SAMPLE_RUN,
        genomes: [{ windowId: 'win_1', genomeName: 'x'.repeat(5000), sourceType: 'live-tab', success: true }],
      })
    ).rejects.toThrow(/archive limit/i);
  });

  it('formats a complete Markdown comparative report with matrices and provenance', async () => {
    const { store } = await makeStore();
    const saved = await store.saveRun(SAMPLE_RUN);
    const md = formatRunMarkdown(saved);
    expect(md).toContain('# Comparative Genome Analysis Report');
    expect(md).toContain(saved.runId);
    expect(md).toContain(saved.sha256);
    expect(md).toContain('## Gene Presence / Absence Matrix');
    const doc = JSDOM.fragment(marked.parse(md));
    const geneRows = Array.from(doc.querySelectorAll('table:nth-of-type(2) tbody tr'), row =>
      Array.from(row.cells, cell => cell.textContent)
    );
    expect(geneRows).toEqual([
      ['dnaA', 'Yes', 'Present (A_0001)', 'Present (B_0001)'],
      ['lacZ', 'No', 'Present (A_0002)', 'Absent'],
    ]);
    expect(md).toContain('## Motif Occurrence Counts');
    expect(md).toContain('| `GGCC` | 3 | 1 |');
    expect(md).toContain('## Input Provenance');
    expect(doc.textContent).toContain(SAMPLE_RUN.inputs[0].genomeId);
    expect(doc.textContent).toContain(SAMPLE_RUN.inputs[0].sourceSha256);
  });

  it('preserves table columns and renders imported labels as literal text', async () => {
    const { store } = await makeStore();
    const run = structuredClone(SAMPLE_RUN);
    // Labels can contain pipes, line breaks, or characters used by Markdown.
    run.genomes[0].genomeName = 'sample | control\r\n*duplicate* <batch>';
    run.genomes[1] = { ...run.genomes[1], success: false, error: 'Missing | source\nTry again' };
    run.inputs[0].genomeName = run.genomes[0].genomeName;
    run.inputs[0].capturedAt = '2026-12-19T00:00:00.000Z';
    run.geneMatrix[0].gene = '[label] | test';
    run.geneMatrix[0].byGenome.win_1.locus_tag = 'A|1';
    run.motifMatrix[0].motif = 'AC|GT';

    const md = formatRunMarkdown(await store.saveRun(run));
    const tables = marked.lexer(md).filter(token => token.type === 'table');
    expect(tables.map(table => table.header.length)).toEqual([7, 4, 3]);
    const doc = JSDOM.fragment(marked.parse(md));
    const cells = Array.from(doc.querySelectorAll('td, th'), cell => cell.textContent);
    expect(cells).toContain('sample | control *duplicate* <batch>');
    expect(cells).toContain('Error: Missing | source Try again');
    expect(cells).toContain('[label] | test');
    expect(cells).toContain('Present (A|1)');
    expect(cells).toContain('AC|GT');
    expect(doc.textContent).toContain(run.inputs[0].capturedAt);
  });
});

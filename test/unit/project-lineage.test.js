import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire, isBuiltin } from 'node:module';
import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const { projectHistory } = require('../../src/main/workspace-projects');
const { AnalysisRunStore } = require('../../src/main/analysis-run-store');
const { genomeSourceId } = require('../../src/main/genome-source');
const { switchCatalog } = require('../../src/main/project-catalog-migration');

describe('read-only recorded project evidence', () => {
  let dir;
  let id;
  let foreignId;
  let runs;
  let sessions;
  const firstHash = 'a'.repeat(64);
  const nextHash = 'b'.repeat(64);
  const privateHash = 'c'.repeat(64);

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-lineage-'));
    // There are no source or report files. Catalog paths are metadata only.
    const source = path.join(dir, 'missing.fa');
    const foreignSource = path.join(dir, 'foreign.fa');
    id = genomeSourceId(source);
    foreignId = genomeSourceId(foreignSource);
    await fs.writeFile(
      path.join(dir, 'projects.json'),
      JSON.stringify({
        projects: {
          p1: { name: 'Neutral metadata', dataFolderPath: dir, files: [{ id: 'f1', absolutePath: source }] },
          p2: { name: 'Other metadata', dataFolderPath: dir, files: [{ id: 'f2', absolutePath: foreignSource }] },
        },
      })
    );
    sessions = [
      { id: 'session_p1', projects: [{ id: 'p1' }], preview: 'PRIVATE CHAT PREVIEW' },
      { id: 'session_p2', projects: [{ id: 'p2' }], preview: 'PRIVATE FOREIGN PREVIEW' },
    ];
    runs = new AnalysisRunStore({ storageFilePath: path.join(dir, 'runs.json') });
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  async function populate() {
    const r1 = await runs.saveRun({
      projectIds: ['p1', 'p2'],
      conversationId: 'session_p2',
      inputs: [
        { genomeId: id, sourceSha256: firstHash, genomeName: 'PRIVATE DATA' },
        { genomeId: foreignId, sourceSha256: privateHash, genomeName: 'PRIVATE FOREIGN DATA' },
        { genomeId: id, sourceSha256: 'legacy-unverified' },
      ],
    });
    const r2 = await runs.saveRun({
      projectIds: ['p1'],
      conversationId: 'session_p1',
      inputs: [{ genomeId: id, sourceSha256: nextHash }],
    });
    await runs.saveRun({ projectIds: ['p2'], inputs: [{ genomeId: foreignId, sourceSha256: privateHash }] });
    return { r1, r2 };
  }

  it.each(['json', 'sqlite'])(
    'compares captured hashes using existing %s project metadata without source/report reads',
    async backend => {
      if (backend === 'sqlite' && !isBuiltin('node:sqlite')) return;
      const { r1, r2 } = await populate();
      if (backend === 'sqlite') await switchCatalog(dir, 'enable');
      const history = await projectHistory(dir, 'p1', {
        sessions,
        runStore: runs,
        includeEvidence: true,
        genomeId: id,
        sha256: firstHash,
      });
      expect(history.backend).toBe(backend);
      expect(history.matching).toEqual([r1.runId]);
      expect(history.evidence).toMatchObject({
        sourceVerification: 'not_performed',
        comparisonStatus: 'reference_supplied',
        catalogSourceCount: 1,
        catalogSources: [{ genomeId: id, capturedVersions: 2 }],
        runCount: 2,
      });
      const old = history.evidence.runs.find(r => r.runId === r1.runId);
      expect(old).toMatchObject({
        reportStatus: 'recorded_run_reference',
        runSha256: r1.sha256,
        conversationStatus: 'missing_or_outside_project',
        inputs: [
          { status: 'recorded', genomeId: id, sourceSha256: firstHash, comparison: 'matches_reference' },
          { status: 'unlinked', ordinal: 2 },
          { status: 'unverified', genomeId: id },
        ],
      });
      expect(old).not.toHaveProperty('conversationId');
      expect(old.inputs[1]).not.toHaveProperty('genomeId');
      expect(old.inputs[1]).not.toHaveProperty('sourceSha256');
      expect(history.evidence.runs.find(r => r.runId === r2.runId)).toMatchObject({
        conversationStatus: 'linked',
        conversationId: 'session_p1',
        inputs: [{ status: 'recorded', comparison: 'differs_from_reference' }],
      });
      expect(JSON.stringify(history)).not.toMatch(/PRIVATE|missing\.fa|foreign\.fa|legacy-unverified|session_p2/);
      expect(JSON.stringify(history)).not.toContain(foreignId);
      expect(JSON.stringify(history)).not.toContain(privateHash);
      const invalid = await projectHistory(dir, 'p1', {
        sessions,
        runStore: runs,
        includeEvidence: true,
        genomeId: foreignId,
        sha256: privateHash,
      });
      expect(invalid.evidence.comparisonStatus).toBe('unverified_reference');
      expect(invalid.matching).toEqual([]);
      await expect(projectHistory(dir, 'unknown', { sessions, runStore: runs, includeEvidence: true })).rejects.toThrow(
        'Project is unavailable'
      );
    }
  );

  it('renders explicit metadata inspection through Project Manager, with no stale results or raw payload', async () => {
    await populate();
    const dom = new JSDOM(
      '<div id="projectHistoryModal"><h3 id="projectHistoryTitle"></h3><div id="projectHistoryBody"></div></div>'
    );
    const api = {
      getProjectHistory: vi.fn(async (projectId, filter) => ({
        success: true,
        ...(await projectHistory(dir, projectId, { ...filter, sessions, runStore: runs })),
      })),
    };
    const context = vm.createContext({ window: { electronAPI: api }, document: dom.window.document, console });
    vm.runInContext(
      await fs.readFile(path.resolve(__dirname, '../../src/renderer/modules/ProjectManagerWindow.js'), 'utf8'),
      context
    );
    const manager = Object.create(context.window.ProjectManagerWindow.prototype);
    manager.projects = new Map([
      ['p1', { name: 'Neutral metadata' }],
      ['p2', { name: 'Other metadata' }],
    ]);
    manager.showModal = vi.fn();
    try {
      await manager.openProjectHistoryModal('p1', { genomeId: id, sha256: firstHash });
      expect(api.getProjectHistory).toHaveBeenCalledWith('p1', {
        genomeId: id,
        sha256: firstHash,
        includeEvidence: true,
      });
      const inspector = dom.window.document.querySelector('#projectEvidenceInspector');
      expect(inspector.textContent).toContain(
        'Current file contents, saved report files and scientific results are not verified'
      );
      expect(inspector.textContent).toContain('2 recorded versions differ');
      expect(inspector.textContent).toContain('Matches supplied reference');
      expect(inspector.textContent).toContain('Differs from supplied reference');
      expect(inspector.textContent).toContain('Missing or outside-project source reference (identity withheld)');
      expect(inspector.textContent).not.toContain(foreignId);
      expect(inspector.textContent).not.toContain(privateHash);
      let release;
      api.getProjectHistory.mockImplementationOnce(
        () =>
          new Promise(resolve => {
            release = resolve;
          })
      );
      const pending = manager.openProjectHistoryModal('p1');
      await manager.openProjectHistoryModal('p2');
      release({
        success: true,
        linked: [],
        evidence: { version: 1, catalogSources: [{ genomeId: 'stale-marker', capturedVersions: 1 }] },
      });
      await pending;
      expect(dom.window.document.querySelector('#projectEvidenceInspector').textContent).not.toContain('stale-marker');
    } finally {
      dom.window.close();
    }
  });
});

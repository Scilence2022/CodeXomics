import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire, isBuiltin } from 'node:module';
import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const { ProjectRepository } = require('../../src/main/project-catalog');
const { ensureDefaultSqliteStorage } = require('../../src/main/project-catalog-migration');
const { ensureDefaultChatSqliteStorage } = require('../../src/main/workspace-chat-session-migration');
const { WorkspaceChatSessionStore } = require('../../src/main/workspace-chat-session-store');
const { AnalysisRunStore } = require('../../src/main/analysis-run-store');
const { runLongTermMemoryDatabase } = require('../../src/main/long-term-memory-sqlite');
const {
  createProjectHandoffBundle,
  verifyProjectHandoffBundle,
  importProjectHandoffBundle,
} = require('../../src/main/project-handoff-bundle');

describe.runIf(isBuiltin('node:sqlite'))('Portable Project Handoff Bundle & Default SQLite Bootstrap', () => {
  let sourceDir;
  let targetDir;

  beforeEach(async () => {
    sourceDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-bundle-src-'));
    targetDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-bundle-dst-'));
  });

  afterEach(async () => {
    await fs.rm(sourceDir, { recursive: true, force: true });
    await fs.rm(targetDir, { recursive: true, force: true });
  });

  it('auto-enables SQLite on fresh profiles and skips profiles that already have JSON catalogs', async () => {
    const projRes = await ensureDefaultSqliteStorage(sourceDir);
    const chatRes = await ensureDefaultChatSqliteStorage(sourceDir);
    expect(projRes.backend).toBe('sqlite');
    expect(chatRes.backend).toBe('sqlite');

    // Second call on the same directory is a no-op.
    const repeatProj = await ensureDefaultSqliteStorage(sourceDir);
    expect(repeatProj.skipped).toBe(true);

    // Existing JSON profile is not silently migrated.
    await fs.writeFile(path.join(targetDir, 'projects.json'), JSON.stringify({ projects: {} }));
    const existingRes = await ensureDefaultSqliteStorage(targetDir);
    expect(existingRes).toEqual({ backend: 'json', skipped: true });
  });

  it('detaches a checksummed copy from its source manifest and rejects foreign project ownership', async () => {
    const repo = new ProjectRepository(sourceDir);
    const sourceManifest = path.join(sourceDir, 'original.gai');
    await fs.writeFile(sourceManifest, 'original manifest');
    const record = { id: 'source', name: 'Neutral project', projectFilePath: sourceManifest,
      files: [{ id: 'item', path: 'notes/item.txt', locationKind: 'internal' }] };
    await repo.patch({ changes: [{ id: 'source', expected: null, project: record }] }, fs.writeFile, fs.writeFile);
    const bundle = await createProjectHandoffBundle(sourceDir, 'source', undefined, {
      includeChats: false, includeAnalyses: false, includeMemories: false,
    });
    const seal = value => {
      for (const section of ['project', 'chats', 'analyses', 'memories']) {
        value.manifest.checksums[section] = createHash('sha256').update(JSON.stringify(value.payload[section])).digest('hex');
      }
      value.manifest.checksums.payload = createHash('sha256').update(JSON.stringify(value.payload)).digest('hex');
      return value;
    };
    const bundlePath = path.join(sourceDir, 'copy.json');
    const forged = structuredClone(bundle);
    Object.assign(forged.payload.project, { projectFilePath: sourceManifest, xmlFilePath: sourceManifest,
      filePath: sourceManifest, dataFolderPath: sourceDir, location: sourceDir, xmlFileName: 'original.gai',
      loadedFromFile: true, justLoaded: true, isCurrentlyOpen: true });
    await fs.writeFile(bundlePath, JSON.stringify(seal(forged)));
    const imported = await importProjectHandoffBundle(sourceDir, bundlePath);
    expect(imported.projectId).not.toBe('source');
    const after = await repo.read();
    expect(after.projects.source).toMatchObject(record);
    const copy = after.projects[imported.projectId];
    expect(copy.files).toEqual(record.files);
    for (const key of ['projectFilePath', 'xmlFilePath', 'filePath', 'dataFolderPath', 'location', 'xmlFileName', 'loadedFromFile', 'justLoaded', 'isCurrentlyOpen']) {
      expect(copy).not.toHaveProperty(key);
    }
    expect(await fs.readFile(sourceManifest, 'utf8')).toBe('original manifest');
    for (const alter of [
      p => { p.project.id = 'foreign'; },
      p => { p.chats = [{ projects: [{ id: 'source' }, { id: 'foreign' }] }]; },
      p => { p.analyses = [{ projectIds: ['foreign'] }]; },
      p => { p.memories = [{ scope: 'project', projectId: 'foreign' }]; },
    ]) {
      const invalid = structuredClone(bundle);
      alter(invalid.payload);
      await fs.writeFile(bundlePath, JSON.stringify(seal(invalid)));
      await expect(importProjectHandoffBundle(sourceDir, bundlePath)).rejects.toThrow(/ownership|cross-project/);
      expect(Object.keys((await repo.read()).projects).sort()).toEqual(Object.keys(after.projects).sort());
    }
  });

  it('exports, verifies, rejects tampering, and imports a full project handoff bundle into a new project ID', async () => {
    await ensureDefaultSqliteStorage(sourceDir);
    await ensureDefaultChatSqliteStorage(sourceDir);
    await ensureDefaultSqliteStorage(targetDir);
    await ensureDefaultChatSqliteStorage(targetDir);

    const srcRepo = new ProjectRepository(sourceDir);
    await srcRepo.patch(
      {
        changes: [
          {
            id: 'proj-orig',
            expected: null,
            project: {
              id: 'proj-orig',
              name: 'E. coli Operon Study',
              projectFilePath: '/secret/local/path/Project.GAI',
              files: [
                {
                  id: 'f1',
                  path: 'data/ecoli.gbk',
                  absolutePath: '/secret/local/path/data/ecoli.gbk',
                  locationKind: 'internal',
                },
              ],
            },
          },
        ],
      },
      fs.writeFile,
      fs.writeFile
    );

    const srcSessions = new WorkspaceChatSessionStore({
      storageFilePath: path.join(sourceDir, 'workspace-chat-sessions.json'),
    });
    await srcSessions.saveSession({
      title: 'Operon Discussion',
      projects: [{ id: 'proj-orig', name: 'E. coli Operon Study' }],
      messages: [{ sender: 'user', message: 'Check lacZ promoter coordinates' }],
    });

    const srcRuns = new AnalysisRunStore({ storageFilePath: path.join(sourceDir, 'workspace-analysis-runs.json') });
    await srcRuns.saveRun({
      projectIds: ['proj-orig'],
      inputs: [{ genomeId: 'g1', sourceSha256: 'sha-ecoli', genomeName: 'E. coli' }],
    });

    await runLongTermMemoryDatabase(sourceDir, {
      action: 'add',
      scope: 'project',
      projectId: 'proj-orig',
      category: 'fact',
      content: 'Strain lacks functional lacY permease',
      importance: 5,
    });

    const bundlePath = path.join(sourceDir, 'handoff.codexomics-bundle.json');
    const bundle = await createProjectHandoffBundle(sourceDir, 'proj-orig', bundlePath);
    expect(verifyProjectHandoffBundle(bundle)).toBe(true);
    expect(bundle.manifest).toMatchObject({
      projectName: 'E. coli Operon Study',
      fileCount: 1,
      chatCount: 1,
      analysisCount: 1,
      memoryCount: 1,
    });
    // Machine-local absolute paths are stripped from portable project record.
    expect(bundle.payload.project.projectFilePath).toBeUndefined();
    expect(bundle.payload.project.files[0].absolutePath).toBeUndefined();

    // Tampering with bundle payload must be rejected.
    const tampered = structuredClone(bundle);
    tampered.payload.project.name = 'Tampered';
    expect(() => verifyProjectHandoffBundle(tampered)).toThrow(/checksum mismatch/);

    // Import into clean target profile assigns a new project ID and binds chats + memories.
    const imported = await importProjectHandoffBundle(targetDir, bundlePath);
    expect(imported.projectId).not.toBe('proj-orig');
    expect(imported).toMatchObject({
      projectName: 'E. coli Operon Study',
      importedChats: 1,
      importedMemories: 1,
      analysisSummariesIncluded: 1,
    });

    const dstCatalog = await new ProjectRepository(targetDir).read();
    expect(dstCatalog.projects[imported.projectId].name).toBe('E. coli Operon Study');
    expect(dstCatalog.projects[imported.projectId].hasUnsavedChanges).toBe(true);

    const dstSessions = new WorkspaceChatSessionStore({
      storageFilePath: path.join(targetDir, 'workspace-chat-sessions.json'),
    });
    const chatHits = await dstSessions.searchSessions({ query: 'lacZ', projectId: imported.projectId });
    expect(chatHits.results).toHaveLength(1);

    const dstMemories = await runLongTermMemoryDatabase(targetDir, {
      action: 'list',
      scope: 'project',
      projectId: imported.projectId,
    });
    expect(dstMemories.memories.map(m => m.content)).toEqual(['Strain lacks functional lacY permease']);
  });
});

describe('ProjectManagerWindow Research Timeline UI', () => {
  it('renders revisions, linked chats/analyses, and project memories in the Details Panel timeline', async () => {
    const html = await fs.readFile(path.resolve(__dirname, '../../src/project-manager.html'), 'utf8');
    const dom = new JSDOM(html);
    const electronAPI = {
      listProjectRevisions: vi.fn(async () => ({
        success: true,
        revisions: [{ version: 2, name: 'Alpha', fileCount: 3, lastModified: '2026-12-23' }],
      })),
      getProjectHistory: vi.fn(async () => ({
        success: true,
        linked: [
          { kind: 'session', record_id: 'ws_chat_99' },
          { kind: 'run', record_id: 'run_42' },
        ],
      })),
      listLongTermMemories: vi.fn(async () => ({
        success: true,
        memories: [{ category: 'fact', content: 'Verified promoter deletion', updatedAt: '2026-12-23' }],
      })),
    };

    const ctx = vm.createContext({
      console,
      window: { electronAPI },
      document: dom.window.document,
      DOMParser: dom.window.DOMParser,
      XMLSerializer: dom.window.XMLSerializer,
    });
    const src = await fs.readFile(
      path.resolve(__dirname, '../../src/renderer/modules/ProjectManagerWindow.js'),
      'utf8'
    );
    vm.runInContext(src, ctx);

    const manager = Object.create(ctx.window.ProjectManagerWindow.prototype);
    manager.currentProject = { id: 'p1', name: 'Alpha' };
    await manager.renderProjectTimeline('p1');

    const text = dom.window.document.getElementById('projectTimelineList').textContent;
    expect(text).toContain('[Revision] v2');
    expect(text).toContain('[Chat] ws_chat_99');
    expect(text).toContain('[Analysis] run_42');
    expect(text).toContain('[Memory (fact)] Verified promoter deletion');
    dom.window.close();
  });
});

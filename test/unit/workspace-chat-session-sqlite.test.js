import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFile as execFileCb } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire, isBuiltin } from 'node:module';
import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const execFile = promisify(execFileCb);
const require = createRequire(import.meta.url);
const { WorkspaceChatSessionStore } = require('../../src/main/workspace-chat-session-store');
const { switchChatSessionStorage } = require('../../src/main/workspace-chat-session-migration');
const { buildFtsQuery } = require('../../src/main/workspace-chat-session-sqlite');

describe.runIf(isBuiltin('node:sqlite'))('Workspace chat sessions SQLite + FTS5 storage', () => {
  let directory;
  let storageFilePath;
  let store;

  beforeEach(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-chat-sqlite-'));
    storageFilePath = path.join(directory, 'workspace-chat-sessions.json');
    store = new WorkspaceChatSessionStore({ storageFilePath });
  });

  afterEach(async () => {
    await fs.rm(directory, { recursive: true, force: true });
  });

  it('migrates sessions to SQLite, supports FTS5 search with project filters, and downgrades losslessly', async () => {
    const s1 = await store.saveSession({
      title: 'E. coli lacZ analysis',
      projects: [{ id: 'proj-1', name: 'Ecoli' }],
      messages: [
        { sender: 'user', message: 'Compare lacZ promoter and CRISPR locus across strains' },
        { sender: 'assistant', message: 'Found conserved promoter motif upstream of lacZ.' },
      ],
    });
    const s2 = await store.saveSession({
      title: 'Yeast genome annotation',
      projects: [{ id: 'proj-2', name: 'Yeast' }],
      messages: [{ sender: 'user', message: 'Inspect centromere repeats and 基因组注释质量' }],
    });

    const jsonSearch = await store.searchSessions({ query: 'lacZ promoter', projectId: 'proj-1' });
    expect(jsonSearch.backend).toBe('json');
    expect(jsonSearch.results.map(r => r.id)).toEqual([s1.id]);

    const enabled = await switchChatSessionStorage(directory, 'enable');
    expect(enabled.backend).toBe('sqlite');
    expect(enabled.imported).toBe(2);

    const health = await switchChatSessionStorage(directory, 'health');
    expect(health).toMatchObject({
      ok: true,
      backend: 'sqlite',
      integrityCheck: 'ok',
      foreignKeyViolations: 0,
      sessionCount: 2,
      projectLinkCount: 2,
      ftsRowCount: 2,
    });

    const ftsHit = await store.searchSessions({ query: 'CRISPR lacZ', projectId: 'proj-1' });
    expect(ftsHit.backend).toBe('sqlite');
    expect(ftsHit.results.map(r => r.id)).toEqual([s1.id]);
    expect(ftsHit.results[0].snippet).toContain('[lacZ]');

    // Special characters and FTS operators are safely quoted.
    expect(buildFtsQuery('E. coli "OR" (K-12)*')).toBe('"E."* AND "coli"* AND "OR"* AND "(K-12)*"*');
    const cjkHit = await store.searchSessions({ query: '基因组注释质量' });
    expect(cjkHit.results.map(r => r.id)).toEqual([s2.id]);

    // Wrong project filter yields empty.
    expect((await store.searchSessions({ query: 'lacZ', projectId: 'proj-2' })).results).toEqual([]);

    // Update, delete, and downgrade back to JSON.
    const s3 = await store.saveSession({
      title: 'Added in SQLite',
      projects: [{ id: 'proj-1', name: 'Ecoli' }],
      messages: [{ sender: 'user', message: 'Plasmid oriC replication origin check' }],
    });
    expect((await store.listSessions({ projectId: 'proj-1' })).map(r => r.id)).toEqual([s3.id, s1.id]);

    const delConflict = await store.deleteSession(s2.id, 99);
    expect(delConflict.deleted).toBe(false);
    const delOk = await store.deleteSession(s2.id, s2.revision);
    expect(delOk.deleted).toBe(true);
    expect((await store.searchSessions({ query: 'centromere' })).results).toEqual([]);

    const downgraded = await switchChatSessionStorage(directory, 'disable');
    expect(downgraded.backend).toBe('json');
    expect(downgraded.exported).toBe(2);

    const freshStore = new WorkspaceChatSessionStore({ storageFilePath });
    const afterList = await freshStore.listSessions();
    expect(afterList.map(r => r.id)).toEqual([s3.id, s1.id]);
  });

  it('preserves optimistic conflict-copy semantics and blocks legacy archive tampering in SQLite mode', async () => {
    await switchChatSessionStorage(directory, 'enable');
    const saved = await store.saveSession({
      title: 'Shared Chat',
      messages: [{ sender: 'user', message: 'first turn' }],
    });
    const updated = await store.saveSession({
      id: saved.id,
      expectedRevision: saved.revision,
      messages: [
        { sender: 'user', message: 'first turn' },
        { sender: 'user', message: 'second turn' },
      ],
    });
    expect(updated.id).toBe(saved.id);
    expect(updated.revision).toBe(2);

    // Stale editor saves with expectedRevision=1 -> creates a conflict copy.
    const conflictCopy = await store.saveSession({
      id: saved.id,
      expectedRevision: 1,
      checkpointId: 'cp-stale-1',
      messages: [{ sender: 'user', message: 'stale branch' }],
    });
    expect(conflictCopy.id).not.toBe(saved.id);
    expect(conflictCopy.copiedFrom).toBe(saved.id);
    expect(conflictCopy.title).toMatch(/^Copy of /);

    const recovered = await store.getSession(saved.id, 'cp-stale-1');
    expect(recovered.id).toBe(conflictCopy.id);

    // Tampering with workspace-chat-sessions.json while SQLite is active is detected.
    await fs.writeFile(storageFilePath, JSON.stringify({ version: 2, sessions: [] }));
    await expect(store.listSessions()).rejects.toThrow(/Legacy chat sessions archive changed/);
    const errHealth = await switchChatSessionStorage(directory, 'health');
    expect(errHealth.ok).toBe(false);
    expect(errHealth.backend).toBe('error');
  });

  it('runs CLI migrate-chat-sessions.cjs for health, enable, search, and disable', async () => {
    await store.saveSession({
      title: 'CLI Search Test',
      messages: [{ sender: 'user', message: 'Inspect rpoB mutation hotspots' }],
    });
    const cli = require.resolve('../../scripts/migrate-chat-sessions.cjs');
    const h1 = JSON.parse((await execFile(process.execPath, [cli, 'health', directory])).stdout);
    expect(h1.backend).toBe('json');

    const en = JSON.parse((await execFile(process.execPath, [cli, 'enable', directory])).stdout);
    expect(en.backend).toBe('sqlite');

    const search = JSON.parse((await execFile(process.execPath, [cli, 'search', directory, 'rpoB'])).stdout);
    expect(search.backend).toBe('sqlite');
    expect(search.results).toHaveLength(1);

    const dis = JSON.parse((await execFile(process.execPath, [cli, 'disable', directory])).stdout);
    expect(dis.backend).toBe('json');
  });

  it('resumes an interrupted two-phase chat session storage switch and rejects unrelated edits', async () => {
    await store.saveSession({
      title: 'Resume Test',
      messages: [{ sender: 'user', message: 'Check crash-safe two-phase switch' }],
    });
    const enabled = await switchChatSessionStorage(directory, 'enable');
    const routePath = path.join(directory, 'workspace-storage', 'chat-sessions-route.json');
    const state = JSON.parse(await fs.readFile(routePath, 'utf8'));

    // Simulate a crash mid-enable after route marker was written with phase='enable'.
    await fs.writeFile(routePath, JSON.stringify({ ...state, phase: 'enable' }));
    await expect(store.listSessions()).rejects.toThrow(/Interrupted/);

    // Unrelated modification to workspace-chat-sessions.json during switch must be rejected.
    await fs.writeFile(storageFilePath, JSON.stringify({ version: 2, sessions: [] }));
    await expect(switchChatSessionStorage(directory, 'resume')).rejects.toThrow(/changed during switch/);

    // Restoring exact original bytes allows resume to complete cleanly.
    await fs.copyFile(path.join(enabled.database, 'original', 'workspace-chat-sessions.json'), storageFilePath);
    const resumed = await switchChatSessionStorage(directory, 'resume');
    expect(resumed.backend).toBe('sqlite');
    expect((await store.listSessions()).length).toBe(1);
  });
});

describe('ProjectManagerWindow storage health and revision history UI', () => {
  it('renders storage health, triggers compaction, lists revisions, and restores an earlier revision', async () => {
    const html = await fs.readFile(path.resolve(__dirname, '../../src/project-manager.html'), 'utf8');
    const dom = new JSDOM(html);
    const electronAPI = {
      getProjectStorageHealth: vi.fn(async () => ({
        success: true,
        ok: true,
        backend: 'sqlite',
        diskBytes: 4096,
        activeProjects: 1,
        removedProjects: 0,
        drafts: 0,
        pendingManifestSaves: 0,
        revisions: 3,
        fileRows: 5,
        integrityCheck: 'ok',
        foreignKeyViolations: 0,
        historyLinks: 2,
        inputRows: 1,
      })),
      compactProjectStorage: vi.fn(async () => ({
        success: true,
        prunedRevisions: 1,
        beforeBytes: 4096,
        afterBytes: 2048,
      })),
      listProjectRevisions: vi.fn(async () => ({
        success: true,
        backend: 'sqlite',
        id: 'p1',
        exists: true,
        removed: false,
        currentVersion: 2,
        currentRevision: 'db:2',
        revisions: [
          {
            version: 2,
            revision: 'db:2',
            isCurrent: true,
            draft: false,
            name: 'Demo v2',
            fileCount: 2,
            checksum: 'bbbb',
          },
          {
            version: 1,
            revision: 'db:1',
            isCurrent: false,
            draft: false,
            name: 'Demo v1',
            fileCount: 1,
            checksum: 'aaaa',
          },
        ],
      })),
      restoreProjectRevision: vi.fn(async () => ({ success: true, id: 'p1', restoredFromVersion: 1, version: 3 })),
      switchProjectStorageBackend: vi.fn(async action => ({
        success: true,
        backend: action === 'disable' ? 'json' : 'sqlite',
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
    manager.projects = new Map([['p1', { id: 'p1', name: 'Demo v2' }]]);
    manager.currentProject = manager.projects.get('p1');
    manager.showNotification = vi.fn();
    manager.hideContextMenus = vi.fn();
    manager.loadProjects = vi.fn(async () => true);
    manager.selectProject = vi.fn(async () => true);

    await manager.openStorageHealthModal();
    expect(dom.window.document.getElementById('storageHealthModal').style.display).toBe('block');
    expect(dom.window.document.getElementById('storageHealthBody').textContent).toContain('SQLITE');
    expect(dom.window.document.getElementById('storageCompactBtn').style.display).toBe('inline-block');
    const switchBtn = dom.window.document.getElementById('storageSwitchBtn');
    expect(switchBtn.style.display).toBe('inline-block');
    expect(switchBtn.dataset.action).toBe('disable');

    await manager.switchStorageBackendFromModal();
    expect(electronAPI.switchProjectStorageBackend).toHaveBeenCalledWith('disable');

    await manager.compactStorageFromModal(20);
    expect(electronAPI.compactProjectStorage).toHaveBeenCalledWith({ keepRevisions: 20, vacuum: true });

    await manager.openRevisionHistoryModal('p1');
    const revBody = dom.window.document.getElementById('revisionHistoryBody');
    expect(revBody.textContent).toContain('Demo v2');
    expect(revBody.textContent).toContain('Demo v1');
    const restoreBtn = revBody.querySelector('button');
    expect(restoreBtn?.textContent).toBe('Restore');

    await manager.restoreRevisionFromModal('p1', 1, 'db:2');
    expect(electronAPI.restoreProjectRevision).toHaveBeenCalledWith('p1', 1, 'db:2');
    expect(manager.loadProjects).toHaveBeenCalled();
    dom.window.close();
  });
});

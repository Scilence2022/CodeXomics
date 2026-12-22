import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire, isBuiltin } from 'node:module';
import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const { runLongTermMemoryDatabase } = require('../../src/main/long-term-memory-sqlite');

describe.runIf(isBuiltin('node:sqlite'))('Persistent Long-Term Memory (SQLite + FTS5)', () => {
  let directory;

  beforeEach(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cx-ltm-'));
  });

  afterEach(async () => {
    await fs.rm(directory, { recursive: true, force: true });
  });

  it('reports uninitialized health without creating a database and supports full CRUD + FTS5 + scope isolation', async () => {
    const emptyHealth = await runLongTermMemoryDatabase(directory, { action: 'health' });
    expect(emptyHealth).toMatchObject({ ok: true, initialized: false, memoryCount: 0, diskBytes: 0 });
    expect((await runLongTermMemoryDatabase(directory, { action: 'list' })).memories).toEqual([]);

    const g1 = await runLongTermMemoryDatabase(directory, {
      action: 'add',
      scope: 'global',
      category: 'preference',
      content: 'Prefer GenBank format and concise Chinese summaries',
      importance: 5,
    });
    expect(g1.deduplicated).toBe(false);

    // Exact duplicate in same scope is deduplicated.
    const dup = await runLongTermMemoryDatabase(directory, {
      action: 'add',
      scope: 'global',
      category: 'preference',
      content: 'Prefer GenBank format and concise Chinese summaries',
      importance: 3,
    });
    expect(dup.deduplicated).toBe(true);
    expect(dup.memory.id).toBe(g1.memory.id);
    expect(dup.memory.importance).toBe(5);

    const p1 = await runLongTermMemoryDatabase(directory, {
      action: 'add',
      scope: 'project',
      projectId: 'proj-alpha',
      category: 'fact',
      content: 'Alpha strain carries lacZ deletion and 质粒抗性基因',
      importance: 4,
    });
    const p2 = await runLongTermMemoryDatabase(directory, {
      action: 'add',
      scope: 'project',
      projectId: 'proj-beta',
      category: 'decision',
      content: 'Beta strain uses different reference coordinate system',
      importance: 4,
    });

    // Project isolation: proj-alpha sees global + proj-alpha, never proj-beta.
    const alphaSearch = await runLongTermMemoryDatabase(directory, {
      action: 'search',
      query: 'lacZ 质粒抗性基因',
      projectId: 'proj-alpha',
      scopeMode: 'global_and_project',
    });
    expect(alphaSearch.memories.map(m => m.id)).toEqual([p1.memory.id]);

    const betaRecall = await runLongTermMemoryDatabase(directory, {
      action: 'recall',
      query: 'coordinate',
      projectId: 'proj-beta',
      scopeMode: 'global_and_project',
      maxItems: 5,
      maxChars: 1200,
    });
    expect(betaRecall.memories.map(m => m.id)).toContain(p2.memory.id);
    expect(betaRecall.memories.map(m => m.id)).toContain(g1.memory.id);
    expect(betaRecall.memories.map(m => m.id)).not.toContain(p1.memory.id);
    expect(betaRecall.promptBlock).toContain('## Persistent Long-Term Memory');

    // project_only omits global memories.
    const projOnly = await runLongTermMemoryDatabase(directory, {
      action: 'recall',
      query: '',
      projectId: 'proj-alpha',
      scopeMode: 'project_only',
    });
    expect(projOnly.memories.map(m => m.id)).toEqual([p1.memory.id]);

    // Update, delete, and health checks.
    const updated = await runLongTermMemoryDatabase(directory, {
      action: 'update',
      id: p1.memory.id,
      content: 'Alpha strain verified lacZ knockout',
      importance: 5,
    });
    expect(updated.memory.content).toBe('Alpha strain verified lacZ knockout');

    const health = await runLongTermMemoryDatabase(directory, { action: 'health' });
    expect(health).toMatchObject({
      ok: true,
      initialized: true,
      integrityCheck: 'ok',
      foreignKeyViolations: 0,
      memoryCount: 3,
      globalCount: 1,
      projectCount: 2,
      ftsRowCount: 3,
    });
    expect(health.diskBytes).toBeGreaterThan(0);

    await runLongTermMemoryDatabase(directory, { action: 'delete', id: p2.memory.id });
    expect((await runLongTermMemoryDatabase(directory, { action: 'health' })).memoryCount).toBe(2);

    const cleared = await runLongTermMemoryDatabase(directory, {
      action: 'clear',
      scope: 'project',
      projectId: 'proj-alpha',
    });
    expect(cleared.cleared).toBe(1);
    expect((await runLongTermMemoryDatabase(directory, { action: 'list' })).memories.map(m => m.id)).toEqual([
      g1.memory.id,
    ]);
  });

  it('suppresses long-term memory recall in benchmark mode and when disabled in settings', async () => {
    const src = await fs.readFile(
      path.resolve(__dirname, '../../src/renderer/modules/chat/services/LLMContextService.js'),
      'utf8'
    );
    const recallMock = vi.fn(async () => ({
      success: true,
      promptBlock: '## Persistent Long-Term Memory\n- [global/preference] Prefer concise output',
    }));
    const ctx = vm.createContext({
      console,
      window: { electronAPI: { recallLongTermMemories: recallMock } },
    });
    vm.runInContext(src, ctx);

    let benchmarkMode = false;
    let enabled = true;
    const chatManager = {
      isBenchmarkMode: () => benchmarkMode,
      configManager: {
        get: () => ({ longTermMemoryEnabled: enabled, longTermMemoryScope: 'global_and_project' }),
      },
      activeProjectId: 'proj-1',
    };
    const svc = new ctx.LLMContextService({}, chatManager);

    await svc.prepareLongTermMemoryForTurn('summarize genome');
    expect(recallMock).toHaveBeenCalledTimes(1);
    expect(svc.getLongTermMemoryContextString()).toContain('Prefer concise output');

    // Benchmark mode MUST suppress memory recall and injection.
    benchmarkMode = true;
    expect(svc.getLongTermMemoryContextString()).toBe('');
    await svc.prepareLongTermMemoryForTurn('summarize genome');
    expect(recallMock).toHaveBeenCalledTimes(1);

    // Disabled in settings suppresses recall.
    benchmarkMode = false;
    enabled = false;
    await svc.prepareLongTermMemoryForTurn('summarize genome');
    expect(recallMock).toHaveBeenCalledTimes(1);
    expect(svc.getLongTermMemoryContextString()).toBe('');
  });
});

describe('StorageMemorySettingsManager UI', () => {
  it('renders unified storage status and manages persistent memories in Settings', async () => {
    const dom = new JSDOM(`
      <div id="workspaceStorageStatusList"></div>
      <button id="refreshWorkspaceStorageBtn"></button>
      <input type="checkbox" id="longTermMemoryEnabled" checked />
      <select id="longTermMemoryScope"><option value="global_and_project">G+P</option><option value="global_only">G</option></select>
      <select id="longTermMemoryCategory"><option value="preference">Pref</option></select>
      <input id="longTermMemoryInput" value="Always use FASTA" />
      <button id="addLongTermMemoryBtn"></button>
      <input id="longTermMemorySearchInput" />
      <button id="clearLongTermMemoryBtn"></button>
      <div id="longTermMemoryList"></div>
    `);

    const memories = [{ id: 'mem_1', scope: 'global', category: 'preference', content: 'Prefer GenBank' }];
    const electronAPI = {
      getProjectStorageHealth: vi.fn(async () => ({
        success: true,
        ok: true,
        backend: 'json',
        sqliteAvailable: true,
        diskBytes: 1024,
        activeProjects: 2,
        revisions: 2,
      })),
      getChatSessionStorageHealth: vi.fn(async () => ({
        success: true,
        ok: true,
        backend: 'sqlite',
        sqliteAvailable: true,
        diskBytes: 8192,
        sessionCount: 4,
      })),
      getLongTermMemoryHealth: vi.fn(async () => ({
        success: true,
        ok: true,
        diskBytes: 4096,
        memoryCount: 1,
        globalCount: 1,
        projectCount: 0,
      })),
      switchProjectStorageBackend: vi.fn(async () => ({ success: true, backend: 'sqlite' })),
      switchChatSessionStorage: vi.fn(async () => ({ success: true, backend: 'json' })),
      listLongTermMemories: vi.fn(async () => ({ success: true, memories })),
      addLongTermMemory: vi.fn(async entry => {
        memories.push({ id: 'mem_2', ...entry });
        return { success: true };
      }),
      deleteLongTermMemory: vi.fn(async () => ({ success: true })),
      clearLongTermMemories: vi.fn(async () => ({ success: true })),
    };

    const configStore = { chatboxSettings: { longTermMemoryEnabled: true, longTermMemoryScope: 'global_and_project' } };
    const configManager = {
      get: key => configStore[key],
      set: (key, value) => {
        configStore[key] = value;
      },
    };

    const src = await fs.readFile(
      path.resolve(__dirname, '../../src/renderer/modules/StorageMemorySettingsManager.js'),
      'utf8'
    );
    const ctx = vm.createContext({
      console,
      window: { electronAPI },
      document: dom.window.document,
      setTimeout,
      clearTimeout,
    });
    vm.runInContext(src, ctx);

    const mgr = new ctx.window.StorageMemorySettingsManager(configManager);
    await mgr.refreshStorageStatus();
    const statusText = dom.window.document.getElementById('workspaceStorageStatusList').textContent;
    expect(statusText).toContain('Project Catalog');
    expect(statusText).toContain('Chat Sessions (FTS5)');
    expect(statusText).toContain('Long-Term Memory (SQLite + FTS5)');

    await mgr.refreshMemoryList();
    expect(dom.window.document.getElementById('longTermMemoryList').textContent).toContain('Prefer GenBank');
    dom.window.close();
  });

  it('renders linked chats, analysis runs, and matched input provenance in ProjectManagerWindow', async () => {
    const html = await fs.readFile(path.resolve(__dirname, '../../src/project-manager.html'), 'utf8');
    const dom = new JSDOM(html);
    const electronAPI = {
      getProjectHistory: vi.fn(async () => ({
        success: true,
        backend: 'sqlite',
        projectId: 'p1',
        linked: [
          { kind: 'session', record_id: 'ws_chat_1' },
          { kind: 'run', record_id: 'run_matched' },
          { kind: 'run', record_id: 'run_other' },
        ],
        matching: ['run_matched'],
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
    manager.projects = new Map([['p1', { id: 'p1', name: 'Alpha' }]]);
    manager.currentProject = manager.projects.get('p1');
    manager.hideContextMenus = vi.fn();
    manager.showNotification = vi.fn();

    await manager.openProjectHistoryModal('p1', { genomeId: 'g1', sha256: 'sha1' });
    const text = dom.window.document.getElementById('projectHistoryBody').textContent;
    expect(text).toContain('ws_chat_1');
    expect(text).toContain('run_matched (used matching input version)');
    expect(text).toContain('run_other');
    dom.window.close();
  });
});

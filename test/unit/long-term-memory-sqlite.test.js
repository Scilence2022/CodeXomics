// @vitest-environment node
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
      domain: 'memory',
      scope: 'global',
      category: 'preference',
      content: 'Prefer GenBank format and concise Chinese summaries',
      importance: 5,
    });
    expect(g1.deduplicated).toBe(false);

    // Exact duplicate in same scope is deduplicated.
    const dup = await runLongTermMemoryDatabase(directory, {
      action: 'add',
      domain: 'memory',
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
      domain: 'memory',
      scope: 'project',
      projectId: 'proj-alpha',
      category: 'fact',
      content: 'Alpha strain carries lacZ deletion and 质粒抗性基因',
      importance: 4,
    });
    const p2 = await runLongTermMemoryDatabase(directory, {
      action: 'add',
      domain: 'memory',
      scope: 'project',
      projectId: 'proj-beta',
      category: 'decision',
      content: 'Beta strain uses different reference coordinate system',
      importance: 4,
    });

    // Project isolation: proj-alpha sees global + proj-alpha, never proj-beta.
    const alphaSearch = await runLongTermMemoryDatabase(directory, {
      action: 'search',
      domain: 'memory',
      query: 'lacZ 质粒抗性基因',
      projectId: 'proj-alpha',
      scopeMode: 'global_and_project',
    });
    expect(alphaSearch.memories.map(m => m.id)).toEqual([p1.memory.id]);

    const betaRecall = await runLongTermMemoryDatabase(directory, {
      action: 'recall',
      domain: 'memory',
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
      domain: 'memory',
      query: '',
      projectId: 'proj-alpha',
      scopeMode: 'project_only',
    });
    expect(projOnly.memories.map(m => m.id)).toEqual([p1.memory.id]);

    // Update, delete, and health checks.
    const updated = await runLongTermMemoryDatabase(directory, {
      action: 'update',
      domain: 'memory',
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

    await runLongTermMemoryDatabase(directory, { action: 'delete', domain: 'memory', id: p2.memory.id });
    expect((await runLongTermMemoryDatabase(directory, { action: 'health' })).memoryCount).toBe(2);

    const cleared = await runLongTermMemoryDatabase(directory, {
      action: 'clear',
      domain: 'memory',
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
    const recallMock = vi.fn(async ({ domain }) => ({
      success: true,
      promptBlock:
        domain === 'memory'
          ? '## Persistent Long-Term Memory\n- [global/preference] Prefer concise output'
          : '## Knowledge Base\n- [project/literature] Literature citation',
    }));
    const ctx = vm.createContext({
      console,
      RequestLanguage: require('../../src/renderer/modules/chat/services/RequestLanguage'),
      window: { electronAPI: { recallLongTermMemories: recallMock } },
    });
    vm.runInContext(src, ctx);

    let benchmarkMode = false;
    let enabled = true;
    let knowledgeEnabled;
    let memoryScope = 'global_only';
    const chatManager = {
      isBenchmarkMode: () => benchmarkMode,
      configManager: {
        get: () => ({
          longTermMemoryEnabled: enabled,
          longTermMemoryScope: memoryScope,
          knowledgeBaseEnabled: knowledgeEnabled,
          knowledgeBaseScope: 'project_only',
        }),
      },
      activeProjectId: 'proj-1',
    };
    const svc = new ctx.LLMContextService({}, chatManager);

    await svc.prepareLongTermMemoryForTurn('summarize genome');
    expect(recallMock).toHaveBeenCalledTimes(2);
    expect(recallMock).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ domain: 'memory', scopeMode: 'global_only' })
    );
    expect(recallMock).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ domain: 'knowledge', scopeMode: 'project_only' })
    );
    expect(svc.getLongTermMemoryContextString()).toContain('Prefer concise output');
    expect(svc.getLongTermMemoryContextString()).toContain(
      '## Knowledge Base\n- [project/literature] Literature citation'
    );

    // Benchmark mode MUST suppress memory recall and injection.
    benchmarkMode = true;
    expect(svc.getLongTermMemoryContextString()).toBe('');
    await svc.prepareLongTermMemoryForTurn('summarize genome');
    expect(recallMock).toHaveBeenCalledTimes(2);

    // Disabled in settings suppresses recall.
    benchmarkMode = false;
    enabled = false;
    await svc.prepareLongTermMemoryForTurn('summarize genome');
    expect(recallMock).toHaveBeenCalledTimes(2);
    expect(svc.getLongTermMemoryContextString()).toBe('');

    // Explicit independent enablement overrides the legacy shared option.
    knowledgeEnabled = true;
    await svc.prepareLongTermMemoryForTurn('summarize document');
    expect(recallMock).toHaveBeenCalledTimes(3);
    expect(recallMock).toHaveBeenLastCalledWith(expect.objectContaining({ domain: 'knowledge' }));
    expect(svc.getLongTermMemoryContextString()).not.toContain('Prefer concise output');
    expect(svc.getLongTermMemoryContextString()).toContain('Literature citation');

    enabled = true;
    knowledgeEnabled = false;
    await svc.prepareLongTermMemoryForTurn('format output');
    expect(recallMock).toHaveBeenCalledTimes(4);
    expect(recallMock).toHaveBeenLastCalledWith(expect.objectContaining({ domain: 'memory' }));
    expect(svc.getLongTermMemoryContextString()).toContain('Prefer concise output');
    expect(svc.getLongTermMemoryContextString()).not.toContain('Literature citation');

    // A narrowed scope must not reuse the previously prepared memory block.
    memoryScope = 'project_only';
    expect(svc.getLongTermMemoryContextString()).toBe('');

    // An unavailable memory backend must not suppress valid knowledge.
    knowledgeEnabled = true;
    recallMock.mockRejectedValueOnce(new Error('memory unavailable'));
    await svc.prepareLongTermMemoryForTurn('summarize document');
    expect(svc.getLongTermMemoryContextString()).not.toContain('Prefer concise output');
    expect(svc.getLongTermMemoryContextString()).toContain('Literature citation');
  });

  it('injects recalled long-term memory into ChatManager dynamic and custom system prompts using the active user query', async () => {
    const chatSrc = await fs.readFile(path.resolve(__dirname, '../../src/renderer/modules/ChatManager.js'), 'utf8');
    const prepareMock = vi.fn(async () => '## Persistent Long-Term Memory\n- [global/preference] Prefer GenBank');
    const ctx = vm.createContext({
      console,
      window: {},
      document: { getElementById: () => null },
      RequestLanguage: { hasNonEnglishText: () => false, maskTranslationValues: s => s },
    });
    const ChatManagerClass = vm.runInContext(`${chatSrc}\n;ChatManager;`, ctx);

    const makeChat = ({
      customPrompt = '',
      memoryBlock = '## Persistent Long-Term Memory\n- [global/preference] Prefer GenBank\n',
    } = {}) => {
      const chat = Object.create(ChatManagerClass.prototype);
      chat.currentMessage = 'analyze lacZ operon';
      chat.chatHistory = [];
      chat.mcpServerManager = null;
      chat.dynamicToolsEnabled = true;
      chat.dynamicTools = {
        generateDynamicSystemPrompt: vi.fn(async () => ({
          systemPrompt: 'BASE_DYNAMIC_PROMPT',
          nativeTools: [],
        })),
      };
      chat.configManager = {
        get: (key, fallback) => {
          if (key === 'chatboxSettings.customSystemPrompt') return customPrompt;
          if (key === 'chatboxSettings.enableDynamicToolsRegistry') return true;
          return fallback;
        },
      };
      chat.services = {
        skill: { ensureSnapshot: vi.fn(async () => {}) },
        context: {
          prepareLongTermMemoryForTurn: prepareMock,
          getSkillsContextString: () => '',
          getLongTermMemoryContextString: () => memoryBlock,
        },
      };
      chat.getSystemPromptSectionConfig = () => ({ toggles: { memoryContext: false } });
      chat.getCurrentContextForDynamicTools = () => ({});
      chat.getDocumentScopeTools = () => [];
      chat.getDynamicToolsSelectionLimit = () => 20;
      chat.applySystemPromptSectionConfig = async prompt => prompt;
      chat.createSystemPromptMetadata = async () => ({ mode: 'dynamic' });
      chat.processSystemPromptVariables = prompt => prompt;
      chat.getOptimizedToolContext = () => 'TOOL_CTX';
      return chat;
    };

    // 1. Dynamic Tools Registry path (default active path) receives active userMessage and appends memory.
    const dynamicChat = makeChat();
    const dynamicPrompt = await dynamicChat.buildSystemMessage({ userMessage: 'inspect lacZ' });
    expect(prepareMock).toHaveBeenCalledWith('inspect lacZ');
    expect(dynamicPrompt).toContain('BASE_DYNAMIC_PROMPT');
    expect(dynamicPrompt).toContain('## Persistent Long-Term Memory');

    // 2. Falls back to getLastUserQuery() when userMessage option is omitted, and injects into custom prompt.
    const customChat = makeChat({ customPrompt: 'CUSTOM_PROMPT' });
    const customPrompt = await customChat.buildSystemMessage({});
    expect(prepareMock).toHaveBeenCalledWith('analyze lacZ operon');
    expect(customPrompt).toContain('CUSTOM_PROMPT');
    expect(customPrompt).toContain('## Persistent Long-Term Memory');
  });
});

describe('StorageMemorySettingsManager UI', () => {
  it('renders unified storage status and supports adding, filtering, pinning, editing, and guarded clearing of memories', async () => {
    const dom = new JSDOM(`
      <div id="workspaceStorageStatusList"></div>
      <button id="refreshWorkspaceStorageBtn"></button>
      <input type="checkbox" id="longTermMemoryEnabled" checked />
      <select id="longTermMemoryScope"><option value="global_and_project">G+P</option><option value="global_only">G</option></select>
      <select id="longTermMemoryAddScope"><option value="global">Global</option><option value="project">Project</option></select>
      <input id="longTermMemoryAddProjectId" value="" />
      <select id="longTermMemoryCategory"><option value="preference">Pref</option><option value="fact">Fact</option></select>
      <select id="longTermMemoryAddImportance"><option value="5">5</option><option value="4" selected>4</option><option value="3">3</option></select>
      <input id="longTermMemoryInput" value="Always use FASTA" />
      <button id="addLongTermMemoryBtn"></button>
      <input id="longTermMemorySearchInput" />
      <select id="longTermMemoryFilterScope"><option value="all">All</option><option value="global">Global</option><option value="project">Project</option></select>
      <select id="longTermMemoryFilterCategory"><option value="all">All</option><option value="preference">Pref</option><option value="fact">Fact</option></select>
      <button id="exportLongTermMemoryBtn"></button>
      <button id="importLongTermMemoryBtn"></button>
      <button id="clearLongTermMemoryBtn"></button>
      <div id="longTermMemorySummary"></div>
      <div id="longTermMemoryList"></div>
    `);

    const memories = [
      {
        id: 'mem_1',
        domain: 'memory',
        scope: 'global',
        category: 'preference',
        content: 'Prefer GenBank',
        source: 'user',
        importance: 3,
        updatedAt: '2026-12-23T08:00:00.000Z',
      },
    ];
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
        memoryCount: memories.length,
        globalCount: memories.filter(m => m.scope === 'global').length,
        projectCount: memories.filter(m => m.scope === 'project').length,
      })),
      switchProjectStorageBackend: vi.fn(async () => ({ success: true, backend: 'sqlite' })),
      switchChatSessionStorage: vi.fn(async () => ({ success: true, backend: 'json' })),
      listLongTermMemories: vi.fn(async opts => ({
        success: true,
        memories: memories.filter(
          m => (!opts?.scope || m.scope === opts.scope) && (!opts?.category || m.category === opts.category)
        ),
      })),
      addLongTermMemory: vi.fn(async entry => {
        memories.push({ id: `mem_${memories.length + 1}`, updatedAt: '2026-12-23T08:10:00.000Z', ...entry });
        return { success: true };
      }),
      updateLongTermMemory: vi.fn(async patch => {
        const target = memories.find(m => m.id === patch.id);
        if (target) Object.assign(target, patch);
        return { success: true, memory: target };
      }),
      deleteLongTermMemory: vi.fn(async id => {
        const idx = memories.findIndex(m => m.id === id);
        if (idx >= 0) memories.splice(idx, 1);
        return { success: true };
      }),
      clearLongTermMemories: vi.fn(async () => {
        memories.length = 0;
        return { success: true };
      }),
    };

    const configStore = { chatboxSettings: { longTermMemoryEnabled: true, longTermMemoryScope: 'global_and_project' } };
    const configManager = {
      get: key => configStore[key],
      set: (key, value) => {
        configStore[key] = value;
      },
    };

    const confirmMock = vi.fn(() => false);
    const src = await fs.readFile(
      path.resolve(__dirname, '../../src/renderer/modules/StorageMemorySettingsManager.js'),
      'utf8'
    );
    const ctx = vm.createContext({
      console,
      window: { electronAPI, confirm: confirmMock },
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
    expect(statusText).toContain('Memory & Knowledge Base (SQLite + FTS5)');

    await mgr.refreshMemoryList();
    const listEl = dom.window.document.getElementById('longTermMemoryList');
    expect(listEl.textContent).toContain('Prefer GenBank');
    expect(dom.window.document.getElementById('longTermMemorySummary').textContent).toContain('1 memory');

    // Pin toggles importance from 3 -> 5.
    const pinBtn = [...listEl.querySelectorAll('button')].find(b => b.textContent === 'Pin');
    pinBtn.click();
    await new Promise(r => setTimeout(r, 10));
    expect(electronAPI.updateLongTermMemory).toHaveBeenCalledWith({ id: 'mem_1', domain: 'memory', importance: 5 });

    // Edit -> modify textarea & category -> Save.
    const editBtn = [...listEl.querySelectorAll('button')].find(b => b.textContent === 'Edit');
    editBtn.click();
    await new Promise(r => setTimeout(r, 10));
    const textarea = listEl.querySelector('textarea');
    expect(textarea?.value).toBe('Prefer GenBank');
    textarea.value = 'Prefer GenBank with annotations';
    const saveBtn = [...listEl.querySelectorAll('button')].find(b => b.textContent === 'Save');
    saveBtn.click();
    await new Promise(r => setTimeout(r, 10));
    expect(electronAPI.updateLongTermMemory).toHaveBeenCalledWith({
      id: 'mem_1',
      domain: 'memory',
      content: 'Prefer GenBank with annotations',
      category: 'preference',
      importance: 5,
    });
    expect(listEl.textContent).toContain('Prefer GenBank with annotations');

    // Clear respects confirm=false.
    dom.window.document.getElementById('clearLongTermMemoryBtn').click();
    await new Promise(r => setTimeout(r, 10));
    expect(confirmMock).toHaveBeenCalledTimes(1);
    expect(electronAPI.clearLongTermMemories).not.toHaveBeenCalled();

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

import { describe, expect, it, vi } from 'vitest';
import { loadScript } from '../helpers/load-script';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const FileManager = require('../../src/renderer/modules/FileManager');
const ToolExecutionService = require('../../src/renderer/modules/chat/services/ToolExecutionService');

function harness() {
  const invoke = vi.fn(async () => ({ success: true }));
  const window = { ipcRenderer: { invoke } };
  const dir = 'src/renderer/modules/';
  loadScript(dir + 'benchmark-suites/BenchmarkEvaluatorBase.js', { window });
  loadScript(dir + 'LLMBenchmarkFramework.js', { window, AbortController, setTimeout, clearTimeout, setInterval, clearInterval });
  const suite = new window.BenchmarkEvaluatorBase();
  const framework = Object.create(window.LLMBenchmarkFramework.prototype);
  const states = new Map([['user', { currentChromosome: 'original', displayMode: 'genome' }]]);
  const chat = {
    benchmarkAutomationActive: true,
    listGenomeTabs: async () => ({
      success: true,
      activeWindowId: 'user',
      tabs: Array.from(states.keys(), windowId => ({ windowId })),
    }),
    createGenomeTab: vi.fn(async ({ filePath }) => {
      states.set('owned', { currentChromosome: filePath ? 'BENCHCIRCLE' : null, displayMode: 'genome' });
      return { success: true, windowId: 'owned' };
    }),
    executeToolViaWorkspaceGateway: vi.fn(async (name, { windowId, mode }) => {
      const state = states.get(windowId);
      if (name === 'get_current_state') return { result: { ...state } };
      if (name === 'set_display_mode') state.displayMode = mode;
      return { result: { success: true, mode } };
    }),
  };
  const service = new ToolExecutionService({}, chat);
  framework.chatManager = chat;
  framework.getDefaultWorkingDirectory = () => '/fixtures';
  const run = start =>
    framework.executeTest({
      id: 'workspace',
      instruction: 'Temporary tab {fixtureId}',
      expectedResult: { tool_name: 'close_genome_tab' },
      evaluation: 'automatic',
      setup: context => suite.prepareWorkspace(context, { start }),
    });
  return { chat, states, framework, invoke, service, run, window, suite };
}

describe('workspace benchmark isolation', () => {
  it('switches away from a document and refreshes the gateway scope before the first read', async () => {
    const { chat, framework, run, invoke } = harness();
    const tabs = [{ windowId: 'protein', documentKind: 'structure' },
      { windowId: 'other', inCurrentWorkspace: false }, { windowId: 'user' }];
    chat.listGenomeTabs = async () => ({ success: true, activeWindowId: 'protein', tabs });
    chat.isWorkspaceChatMode = () => true;
    chat.updateWorkspaceWindowsSnapshot = vi.fn();
    framework.sendTestInstruction = vi.fn(async () => {
      throw new Error('reached provider');
    });
    await expect(run('original')).rejects.toThrow('reached provider');
    expect(invoke.mock.calls[0]).toEqual(['window-tabs:switch', 'user']);
    expect(chat.updateWorkspaceWindowsSnapshot).toHaveBeenCalledWith({ windows: tabs, activeWindowId: 'user' });
    expect(chat.updateWorkspaceWindowsSnapshot.mock.invocationCallOrder[0])
      .toBeLessThan(chat.executeToolViaWorkspaceGateway.mock.invocationCallOrder[0]);
    expect(chat.executeToolViaWorkspaceGateway.mock.calls[0][1].windowId).toBe('user');
  });

  it('uses the host active document even when the embedded tab list reports only genomes', async () => {
    const { chat, framework, run, invoke } = harness();
    const windows = [{ windowId: 'protein', documentKind: 'structure' }, { windowId: 'user' }];
    chat.isEmbeddedWorkspaceGenomeView = () => true;
    chat.listGenomeTabs = async () => ({ success: true, currentWindowId: 'user', tabs: [windows[1]] });
    chat.updateWorkspaceWindowsSnapshot = vi.fn();
    invoke.mockResolvedValueOnce({ activeWindowId: 'protein', windows });
    framework.sendTestInstruction = async () => {
      throw new Error('reached provider');
    };
    await expect(run('original')).rejects.toThrow('reached provider');
    expect(invoke.mock.calls.slice(0, 2)).toEqual([
      ['workspace-chat:get-state'], ['window-tabs:switch', 'user'],
    ]);
    expect(chat.updateWorkspaceWindowsSnapshot).toHaveBeenCalledWith({ windows, activeWindowId: 'user' });
  });

  it('reports a document-only workspace as setup failure without invoking the model', async () => {
    const { chat, framework, suite } = harness();
    chat.listGenomeTabs = async () => ({ success: true, activeWindowId: 'doc',
      tabs: [{ windowId: 'doc', documentKind: 'structure' }] });
    framework.isRunning = true;
    framework.testTimeout = 1000;
    framework.attemptToRecoverLLMInteractionData = vi.fn();
    framework.displayTestError = vi.fn();
    framework.sendTestInstruction = vi.fn();
    const result = await framework.runSingleTest({
      id: 'workspace', setup: context => suite.prepareWorkspace(context, { start: 'original' }),
    }, 'automatic_complex');
    expect(result).toMatchObject({ status: 'error', errorPhase: 'setup' });
    expect(result.errors[0]).toMatch(/setup failed.*genome tab/);
    const renderer = {};
    loadScript('src/renderer/modules/BenchmarkStatistics.js', { window: renderer });
    const stats = new renderer.BenchmarkStatistics();
    const testResults = [result, { ...result, errorPhase: 'execution' }];
    const counts = { setupErrors: 1, executionErrors: 1, errorTests: 2 };
    const suiteStats = stats.calculateSuiteStatistics(testResults);
    expect(suiteStats).toMatchObject(counts);
    expect(stats.calculateOverallStatistics([{ testResults, stats: suiteStats }])).toMatchObject(counts);
    expect(framework.sendTestInstruction).not.toHaveBeenCalled();
    expect(chat.executeToolViaWorkspaceGateway).not.toHaveBeenCalled();
  });

  it('closes only the registered structure viewer and restores the genome', async () => {
    const { chat, suite, invoke, window } = harness();
    const cleanups = [];
    const owned = { close: vi.fn() };
    const unrelated = { close: vi.fn() };
    window.proteinStructureViewer = { structureWindows: new Map([['existing', unrelated]]) };
    await suite.prepareUiState({ chatManager: chat, deferCleanup: fn => cleanups.push(fn) },
      { modal: 'protein_viewer' });
    chat.benchmarkProteinViewers.add(owned);
    for (const fn of cleanups.reverse()) await fn();
    expect(owned.close).toHaveBeenCalledOnce();
    expect(unrelated.close).not.toHaveBeenCalled();
    expect(chat.benchmarkProteinViewers).toBeUndefined();
    expect(invoke).toHaveBeenCalledWith('window-tabs:switch', 'user');
  });

  it('closes Project Manager on cleanup if it was opened during the test and restores the genome tab', async () => {
    const { chat, suite, invoke, window } = harness();
    const cleanups = [];
    const projectManagerAction = vi.fn(async () => ({ success: true }));
    window.electronAPI = { projectManagerAction };
    chat.isEmbeddedWorkspaceGenomeView = () => true;
    chat.updateWorkspaceWindowsSnapshot = vi.fn();
    invoke
      .mockResolvedValueOnce({ activeWindowId: 'user', windows: [{ windowId: 'user', genomeName: 'ECOLI.gbk' }] })
      .mockResolvedValueOnce({ success: true })
      .mockResolvedValueOnce({ activeWindowId: 'user', windows: [{ windowId: 'user', genomeName: 'ECOLI.gbk' }] });

    await suite.prepareUiState({ chatManager: chat, deferCleanup: fn => cleanups.push(fn) },
      { modal: 'project_manager' });
    for (const fn of cleanups.reverse()) await fn();

    expect(projectManagerAction).toHaveBeenCalledWith({
      action: 'manage_project',
      parameters: { action: 'window', windowAction: 'close' },
    });
    expect(invoke).toHaveBeenCalledWith('window-tabs:switch', 'user');
    expect(chat.updateWorkspaceWindowsSnapshot).toHaveBeenCalledWith({
      windows: [{ windowId: 'user', genomeName: 'ECOLI.gbk' }],
      activeWindowId: 'user',
    });
  });

  it('keeps Project Manager open on cleanup if it was already open before the test', async () => {
    const { chat, suite, invoke, window } = harness();
    const cleanups = [];
    const projectManagerAction = vi.fn(async () => ({ success: true }));
    window.electronAPI = { projectManagerAction };
    chat.isEmbeddedWorkspaceGenomeView = () => true;
    chat.updateWorkspaceWindowsSnapshot = vi.fn();
    const windows = [
      { windowId: 'user', genomeName: 'ECOLI.gbk' },
      { windowId: 'document-pm', documentKind: 'project', title: 'Project Manager - CodeXomics' },
    ];
    invoke
      .mockResolvedValueOnce({ activeWindowId: 'user', windows })
      .mockResolvedValueOnce({ success: true })
      .mockResolvedValueOnce({ activeWindowId: 'user', windows });

    await suite.prepareUiState({ chatManager: chat, deferCleanup: fn => cleanups.push(fn) },
      { modal: 'project_manager' });
    for (const fn of cleanups.reverse()) await fn();

    expect(projectManagerAction).not.toHaveBeenCalled();
    expect(invoke).toHaveBeenCalledWith('window-tabs:switch', 'user');
  });

  it('loads the bundled small circular record with the application parser', async () => {
    const app = {
      populateChromosomeSelect() {},
      updateStatus() {},
      selectChromosome(name) {
        this.currentChromosome = name;
      },
    };
    const loader = new FileManager(app);
    const path = 'test_data/benchmark-circle.gbk';
    loader.currentFile = { path, data: readFileSync(path, 'utf8') };
    loader.updateLoadedFilesList = () => {};
    await loader.parseGenBank();
    expect(app.currentChromosome).toBe('BENCHCIRCLE');
    expect(app.sourceFeatures.BENCHCIRCLE.topology).toBe('circular');
    expect(app.currentSequence.BENCHCIRCLE).toHaveLength(60);
  });

  it('rejects unknown targets, reads actual state and cleans up after a failed operation', async () => {
    const { chat, states, framework, invoke, service, run } = harness();
    framework.sendTestInstruction = async () => {
      states.set('concurrent', {});
      await expect(service.execute('reorder_genome_tabs', { windowId: 'user', position: 1 })).rejects.toThrow(
        'temporary'
      );
      await expect(service.execute('close_genome_tab', { windowId: 'owned' })).rejects.toThrow('Unsupported');
      await expect(service.execute('load_genome_file', {})).rejects.toThrow('Unsupported');
      chat.executeToolViaWorkspaceGateway.mockResolvedValueOnce({ result: { success: true, mode: 'plasmid' } });
      return service.execute('set_display_mode', { mode: 'plasmid' });
    };
    await expect(run('circle')).rejects.toThrow('not active');
    expect(invoke.mock.calls).toEqual([
      ['window-tabs:close', 'owned'],
      ['window-tabs:switch', 'user'],
    ]);
    expect(chat.benchmarkWorkspace).toBeUndefined();
  });

  it('binds the bundled fallback to the instruction, tab guard and scoring copy only', async () => {
    const { chat, framework, invoke, service, window, suite } = harness();
    window.electronAPI = { checkFileExists: async () => ({ exists: false }) };
    const original = '/fixtures/benchmark-circle.gbk';
    const bundled = '/bundle/test_data/benchmark-circle.gbk';
    invoke.mockResolvedValueOnce(bundled);
    const test = {
      id: 'workspace',
      evaluation: 'automatic',
      instruction: 'Open ' + original,
      expectedResult: { tool_sequence: ['create_genome_tab'], parameters: [{ filePath: original }] },
      setup: context => suite.prepareWorkspace(context, { start: 'original', filePath: original }),
    };
    const execution = { controller: new AbortController() };
    framework.sendTestInstruction = async (instruction, options) => {
      expect(instruction).toBe('Open ' + bundled);
      expect(options.testInfo.expectedResult.parameters[0].filePath).toBe(bundled);
      await expect(service.execute('create_genome_tab', { filePath: original })).rejects.toThrow('fixture');
      await service.execute('create_genome_tab', { filePath: bundled });
      return 'Done';
    };
    framework.parseTestResponse = async () => ({});
    framework.estimateTokenCount = framework.countFunctionCalls = framework.calculateInstructionComplexity = () => 1;
    await framework.executeTest(test, execution);
    expect(chat.createGenomeTab).toHaveBeenCalledWith({ filePath: bundled });
    expect(execution.workspaceTest.expectedResult.parameters[0].filePath).toBe(bundled);
    expect(test.expectedResult.parameters[0].filePath).toBe(original);
  });

  it('detects changes to the original genome before cleanup', async () => {
    const { framework, states, invoke, run } = harness();
    framework.sendTestInstruction = async () => {
      states.get('user').currentChromosome = 'changed';
      return 'Done';
    };
    framework.parseTestResponse = async () => ({});
    await expect(run('circle')).rejects.toThrow('original genome');
    expect(invoke).toHaveBeenCalledWith('window-tabs:close', 'owned');
  });

  it('pins fan-out to owned tabs and rejects writes, foreign targets and partial replies', async () => {
    const { chat, states, framework, service, run, invoke } = harness();
    chat.createGenomeTab.mockImplementationOnce(async () => {
      states.set('first', { currentChromosome: 'BENCHCIRCLE', displayMode: 'genome' });
      return { success: true, windowId: 'first' };
    });
    const results = ['first', 'owned'].map(windowId => ({ windowId, success: true }));
    chat.runOnTabs = vi.fn().mockResolvedValueOnce({ success: true, results })
      .mockResolvedValueOnce({ success: true, results: results.slice(0, 1) });
    framework.sendTestInstruction = async () => {
      const ChatManager = require('../../src/renderer/modules/ChatManager');
      chat.isWorkspaceChatMode = () => false;
      chat.activeTurnTarget = await ChatManager.prototype.captureTurnWorkspaceTarget.call(chat);
      expect(ChatManager.prototype.resolveScopedWindowIds.call(chat)).toEqual(['first', 'owned']);
      expect(ChatManager.prototype.resolveScopedWindowIds.call(chat, ['user'])).toEqual([]);
      const batch = params => service.execute('run_on_tabs', { tool: 'get_genome_info', ...params });
      await expect(batch({ tool: 'close_genome_tab' })).rejects.toThrow('temporary');
      await expect(batch({ windowIds: ['user', 'owned'] })).rejects.toThrow('temporary');
      await batch({});
      expect(chat.runOnTabs).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ windowIds: ['first', 'owned'] }));
      return batch({});
    };
    await expect(run('pair')).rejects.toThrow('Both temporary');
    expect(invoke.mock.calls.map(call => call[1])).toEqual(['first', 'owned', 'user']);
  });

  it('closes a partially initialized tab on setup failure', async () => {
    const { chat, invoke, run } = harness();
    chat.createGenomeTab.mockResolvedValue({ success: false, windowId: 'owned', error: 'Missing file' });
    await expect(run('circle')).rejects.toThrow('Missing file');
    expect(invoke).toHaveBeenCalledWith('window-tabs:close', 'owned');
  });

  it('allows read-only view inspection in disposable tabs and gates mutating view tools behind allowViewTools', async () => {
    const { chat, framework, service, suite } = harness();
    framework.parseTestResponse = async () => ({});
    framework.estimateTokenCount = framework.countFunctionCalls = framework.calculateInstructionComplexity = () => 1;
    framework.sendTestInstruction = async () => {
      await service.execute('list_views', {});
      await service.execute('get_viewer_layout', {});
      await expect(service.execute('open_new_view', { title: 'Blocked' })).rejects.toThrow('Unsupported');
      return 'Done';
    };
    await framework.executeTest({
      id: 'workspace-readonly-views',
      instruction: 'Check display mode',
      expectedResult: { tool_name: 'set_display_mode' },
      evaluation: 'automatic',
      setup: context => suite.prepareWorkspace(context, { start: 'circle' }),
    });
    expect(chat.executeToolViaWorkspaceGateway).toHaveBeenCalledWith('list_views', { windowId: 'owned' }, expect.any(Object));
    expect(chat.executeToolViaWorkspaceGateway).toHaveBeenCalledWith('get_viewer_layout', { windowId: 'owned' }, expect.any(Object));

    const second = harness();
    second.framework.parseTestResponse = async () => ({});
    second.framework.estimateTokenCount =
      second.framework.countFunctionCalls =
      second.framework.calculateInstructionComplexity =
        () => 1;
    second.framework.sendTestInstruction = async () => {
      await second.service.execute('open_new_view', { title: 'Plasmid map view' });
      await second.service.execute('switch_to_view', { view_index: 0 });
      return 'Done';
    };
    await second.framework.executeTest({
      id: 'workspace-allow-view-tools',
      instruction: 'Isolate views',
      expectedResult: { tool_sequence: ['open_new_view', 'switch_to_view'] },
      evaluation: 'automatic',
      setup: context => second.suite.prepareWorkspace(context, { start: 'circle', allowViewTools: true }),
    });
    expect(second.chat.executeToolViaWorkspaceGateway).toHaveBeenCalledWith(
      'open_new_view',
      { title: 'Plasmid map view', windowId: 'owned' },
      expect.any(Object)
    );
    expect(second.chat.executeToolViaWorkspaceGateway).toHaveBeenCalledWith(
      'switch_to_view',
      { view_index: 0, windowId: 'owned' },
      expect.any(Object)
    );
  });

  it('cleans up newly created views whether open_new_view returns viewId or view_id', () => {
    const { suite } = harness();
    const views = new Map([['view-1', {}], ['view-2', {}], ['view-3', {}]]);
    const closed = [];
    const switched = [];
    const manager = {
      activeViewId: 'view-1',
      views,
      switchToView: id => {
        manager.activeViewId = id;
        switched.push(id);
      },
      closeView: id => {
        views.delete(id);
        closed.push(id);
      },
    };
    const chatManager = {
      app: { viewManager: manager },
      getLastExecutionData: () => ({
        toolResults: [
          { tool: 'open_new_view', success: true, result: { viewId: 'view-2' } },
          { tool: 'open_new_view', success: true, result: { view_id: 'view-3' } },
        ],
      }),
    };
    // Simulate views-2 and view-3 opened after setup
    views.delete('view-2');
    views.delete('view-3');
    const cleanups = [];
    suite.prepareViews({ chatManager, deferCleanup: fn => cleanups.push(fn) });
    views.set('view-2', {});
    views.set('view-3', {});
    for (const fn of cleanups.reverse()) fn();
    expect(closed).toEqual(['view-2', 'view-3']);
    expect(switched).toContain('view-1');
  });
});

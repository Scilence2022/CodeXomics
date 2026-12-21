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
  loadScript(dir + 'LLMBenchmarkFramework.js', { window });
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
});

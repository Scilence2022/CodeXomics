import { readIpcSource } from '../helpers/ipc-source.js';
import { describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { loadScript } from '../helpers/load-script';

const ROOT = process.cwd();

function readSource(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), 'utf-8');
}

describe('benchmark runtime hardening', () => {
  it('extracts tool rounds without feeding diagnostics back into captured logs', () => {
    const logs = [
      '=== FUNCTION CALL ROUND 1/3 ===',
      'Tools to execute: ["search_annotations","search_annotations","get_annotation"]',
      '  [80] Tools to execute: ["preview"]',
      '🎯 [extractToolCallHistoryFromLogs] Found "Tools to execute" at index 137: Tools to execute: ["echo"]',
      'Tools to execute: ["search_annotations"...[TRUNCATED]',
      'Tools to execute: [invalid]',
      '🚫 [Policy] Blocking execution of: toggle_track',
      '=== FUNCTION CALL ROUND 2/3 ===',
      "Tools to execute: ['get_track_status']",
    ].map((message, timestamp) => ({ message, timestamp }));
    const capture = vi.fn(message => logs.push({ message }));
    const { sandbox } = loadScript('src/renderer/modules/LLMBenchmarkFramework.js', {
      console: { log: capture, warn: capture, error: capture },
    });
    const framework = Object.create(sandbox.window.LLMBenchmarkFramework.prototype);
    capture.mockClear();
    const history = framework.extractToolCallHistoryFromLogs(logs);
    expect(capture).not.toHaveBeenCalled();
    expect(history.toolCallRounds).toEqual([
      { current: 1, total: 3, timestamp: 0, tools: ['search_annotations', 'get_annotation'] },
      { current: 2, total: 3, timestamp: 7, tools: ['get_track_status'] },
    ]);
    expect(history.skippedTools).toEqual(['toggle_track']);
  });

  it('reports a failed provider request before evaluating missing tool calls', async () => {
    const { sandbox } = loadScript('src/renderer/modules/LLMBenchmarkFramework.js');
    const framework = Object.create(sandbox.window.LLMBenchmarkFramework.prototype);
    framework.displayEvaluationStart = vi.fn();
    framework.displayEvaluationResult = vi.fn();
    framework.strictAutomaticEvaluator = { evaluate: vi.fn() };
    const test = { evaluation: 'automatic', maxScore: 5 };
    const interaction = {
      request: {
        providerRequests: [
          {
            provider: 'zhongkeyu',
            model: 'deepseek-v4.1-flash',
            streaming: true,
            outcome: 'failed',
            failure: { kind: 'network' },
          },
          {
            provider: 'zhongkeyu',
            model: 'deepseek-v4.1-flash',
            streaming: false,
            outcome: 'failed',
            failure: { kind: 'network' },
          },
        ],
      },
      response: { functionCalls: [], toolExecutions: [] },
    };
    const evaluation = await framework.evaluateTestResult(test, { llmInteractionData: interaction });

    expect(evaluation).toMatchObject({
      status: 'error',
      success: false,
      score: 0,
      errors: [expect.stringContaining('network connection error')],
    });
    expect(framework.strictAutomaticEvaluator.evaluate).not.toHaveBeenCalled();
    expect(
      framework.getProviderFailure({ ...interaction, response: { functionCalls: [{ tool_name: 'get_track_status' }] } })
    ).toBeNull();
    expect(
      framework.getProviderFailure({
        ...interaction,
        request: { providerRequests: [...interaction.request.providerRequests, { outcome: 'completed' }] },
      })
    ).toBeNull();
  });

  it('sets ChatBox working directory through path-info IPC in hardened renderer', () => {
    const source = readSource('src/renderer/modules/chat/services/WorkspaceFileService.js');
    const methodStart = source.indexOf('async setWorkingDirectory');
    const methodEnd = source.indexOf('/**\n   * Get current working directory', methodStart);
    const methodSource = source.slice(methodStart, methodEnd);

    expect(source).toContain('approveWorkingDirectory');
    expect(source).toContain('window.electronAPI?.getSelectedFileInfo');
    expect(source).toContain('infoResult.info?.isDirectory');
    expect(methodSource).not.toMatch(/\brequire\(['"]fs['"]\)/);
    expect(methodSource).not.toMatch(/\brequire\(['"]path['"]\)/);
    expect(methodSource).not.toMatch(/\brequire\(['"]os['"]\)/);
  });

  it.each([{}, { destinationPath: '.' }])(
    'approves the working directory before downloading with %j',
    async options => {
      const { sandbox } = loadScript('src/renderer/modules/chat/services/FileOperationService.js');
      sandbox.window.WorkspaceFileService = loadScript('src/renderer/modules/chat/services/WorkspaceFileService.js', {
        window: sandbox.window,
      }).exported;
      const approveWorkingDirectory = vi.fn().mockResolvedValueOnce({ success: false }).mockResolvedValueOnce({
        success: true,
        path: '/approved',
      });
      const downloadInternetFile = vi.fn().mockResolvedValue({ success: true, filePath: '/approved/genome.gbk' });
      sandbox.window.electronAPI = { approveWorkingDirectory, downloadInternetFile };
      const service = new sandbox.window.FileOperationService(null, { currentWorkingDirectory: '/working' });
      const parameters = { url: 'https://example.test/genome.gbk', ...options };

      expect(await service.downloadInternetFile(parameters)).toMatchObject({ success: false });
      expect(downloadInternetFile).not.toHaveBeenCalled();
      expect(await service.downloadInternetFile(parameters)).toMatchObject({ success: true });
      expect(approveWorkingDirectory).toHaveBeenCalledWith('/working');
      expect(downloadInternetFile).toHaveBeenCalledWith({ ...parameters, destinationPath: '/approved' });
    }
  );

  it('writes BLAST FASTA content through the main-process API', async () => {
    const { exported: BlastManager, sandbox } = loadScript('src/renderer/modules/BlastManager.js');
    const writeFile = vi.fn(async filePath => ({ success: true, filePath }));
    sandbox.window.electronAPI = { writeFile };
    const manager = Object.assign(Object.create(BlastManager.prototype), {
      getPathModule: () => path,
      getAppTempDirectory: async () => '/tmp',
      getCurrentGenomeFilePath: () => null,
    });
    const queryPath = await manager.createTempFastaFile('ARYN');
    expect(writeFile).toHaveBeenCalledWith(queryPath, '>Query_sequence\nARYN');
    expect(await manager.writeSequenceToFile('>chr\nATGC', 'db', 'nucl', { fileName: 'db.fa' })).toBe('/tmp/db.fa');
    expect(writeFile).toHaveBeenCalledWith('/tmp/db.fa', '>chr\nATGC');
    writeFile.mockResolvedValue({ success: false, error: 'Disk full' });
    await expect(manager.createTempFastaFile('ATGC')).rejects.toThrow('Disk full');
  });

  it('prevents benchmark automation from opening file chooser dialogs', () => {
    const source = readSource('src/renderer/modules/chat/services/FileOperationService.js');

    expect(source).toContain('benchmarkAutomationActive');
    expect(source).toContain('requires an explicit filePath during benchmark automation');
    expect(source).toContain('parameters.file_path');
  });

  it('does not use renderer fs fallback in benchmark cleanup or file verification', () => {
    const simpleSuite = readSource('src/renderer/modules/benchmark-suites/AutomaticSimpleSuite.js');
    const complexSuite = readSource('src/renderer/modules/benchmark-suites/AutomaticComplexSuite.js');
    const evaluator = readSource('src/renderer/modules/benchmark-suites/BenchmarkEvaluatorBase.js');
    const combinedSource = [simpleSuite, complexSuite, evaluator].join('\n');

    expect(combinedSource).not.toMatch(/\brequire\(['"]fs['"]\)/);
    expect(combinedSource).toContain('filesystem access is main-process only');
    expect(evaluator).toContain('window.electronAPI.checkFileExists');
  });

  it('keeps a run-level ToolExecutionTracker session during benchmark execution', () => {
    const source = readSource('src/renderer/modules/LLMBenchmarkFramework.js');

    expect(source).toContain('benchmark_run_');
    expect(source).toContain('Started run-level tracker session');
    expect(source).toContain('createdTrackerSessionForTest');
  });

  it('persists benchmark interaction data only through preload file IPC', () => {
    const source = readSource('src/renderer/modules/LLMBenchmarkFramework.js');
    const persistStart = source.indexOf('async persistInteractionDataToDisk');
    const loadStart = source.indexOf('async loadInteractionDataFromDisk');
    const persistSource = source.slice(persistStart, loadStart);
    const loadEnd = source.indexOf('/**\n   * MEMORY SAFETY', loadStart);
    const loadSource = source.slice(loadStart, loadEnd);

    expect(source).toContain('getPathModule()');
    expect(persistSource).toContain('electronAPI.writeFile');
    expect(persistSource).toContain('electronAPI.ensureDirectory');
    expect(persistSource).toContain('electronAPI.writeFile is unavailable');
    expect(loadSource).toContain('window.electronAPI?.readFile');
    expect(persistSource).not.toMatch(/\brequire\(['"]fs['"]\)/);
    expect(persistSource).not.toMatch(/\brequire\(['"]path['"]\)/);
    expect(loadSource).not.toMatch(/\brequire\(['"]fs['"]\)/);
  });

  it('path info IPC returns file and directory type metadata', () => {
    const source = readIpcSource();

    expect(source).toContain('isDirectory: stats.isDirectory()');
    expect(source).toContain('isFile: stats.isFile()');
  });

  it('recovers partial execution data on timeout instead of an empty skeleton', () => {
    const framework = readSource('src/renderer/modules/LLMBenchmarkFramework.js');

    expect(framework).toContain('reconstructInteractionDataFromPartialExecution');
    expect(framework).toContain('timeout_partial_execution');
    expect(framework).toContain('tracker.getTestExecutions(test.id)');
    // The recovery path must consult request-scoped execution data, not only
    // conversation history / lastResponse, or timed-out tests lose all calls.
    const recoveryStart = framework.indexOf('async attemptToRecoverLLMInteractionData');
    const recoveryEnd = framework.indexOf('reconstructInteractionDataFromPartialExecution', recoveryStart);
    const recoverySource = framework.slice(recoveryStart, recoveryEnd);
    expect(recoverySource).toContain('getLastExecutionData');
    expect(recoverySource).toContain('trackedExecutions');
  });

  it('marks provider request boundaries and timeout diagnostics for stall analysis', () => {
    const framework = readSource('src/renderer/modules/LLMBenchmarkFramework.js');
    const config = readSource('src/renderer/modules/LLMConfigManager.js');

    expect(framework).toContain('[Benchmark][request] sending test');
    expect(framework).toContain('LLM returned in');
    expect(framework).toContain('[Benchmark][timeout]');
    expect(config).toContain('[LLM][local] non-streaming request start');
    expect(config).toContain('streaming request start');
  });

  it('exposes a 10-minute global test timeout option in the benchmark UI', () => {
    const source = readSource('src/renderer/modules/BenchmarkUI.js');

    const occurrences = source.match(/<option\b[^>]*\bvalue="600000"[^>]*>10 minutes<\/option>/g) || [];
    expect(occurrences.length).toBeGreaterThanOrEqual(2);
  });

  it('extends call-only mode to grouped alternatives and documented equivalents', () => {
    const framework = readSource('src/renderer/modules/LLMBenchmarkFramework.js');

    const callOnlyStart = framework.indexOf('applyCallOnlyMode(test)');
    const callOnlyEnd = framework.indexOf('abortTimedOutConversation', callOnlyStart);
    const callOnlySource = framework.slice(callOnlyStart, callOnlyEnd);
    expect(callOnlySource).toContain('.flat()');
    expect(callOnlySource).toContain('toolEquivalents');
    expect(callOnlySource).toContain('callOnlyNames.add(equivalent)');
  });

  it('keeps expected coverage out of the ChatBox round loop', () => {
    expect(readSource('src/renderer/modules/ChatManager.js')).not.toContain('shouldStopAfterRound');
    expect(readSource('src/renderer/modules/LLMBenchmarkFramework.js')).not.toContain('shouldStopAfterRound');
  });

  it('persists tool failure reasons in interaction records', () => {
    const framework = readSource('src/renderer/modules/LLMBenchmarkFramework.js');

    expect(framework).toContain('const error = execution.error || execution.result?.error');
    expect(framework).toContain('error: error ? String(error).substring(0, 300) : null');
  });
});

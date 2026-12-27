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

  it('keeps expected coverage out of the ChatBox round loop', () => {
    expect(readSource('src/renderer/modules/ChatManager.js')).not.toContain('shouldStopAfterRound');
    expect(readSource('src/renderer/modules/LLMBenchmarkFramework.js')).not.toContain('shouldStopAfterRound');
  });
});

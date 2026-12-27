import { createRequire } from 'node:module';
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { loadScript } from '../helpers/load-script';

const require = createRequire(import.meta.url);

function readSource(relativePath) {
  return fs.readFileSync(path.join(process.cwd(), relativePath), 'utf8');
}

describe('unattended mode blocks modal prompts', () => {
  const { exported: BlastManager } = loadScript('src/renderer/modules/BlastManager.js');

  afterEach(() => {
    delete globalThis.window;
  });

  beforeEach(() => {
    globalThis.window = {};
  });

  it('is off by default', () => {
    expect(BlastManager.isUnattended()).toBe(false);
  });

  it('reports unattended once enabled and restores the previous value', () => {
    const restore = BlastManager.setUnattended(true);
    expect(BlastManager.isUnattended()).toBe(true);

    restore();
    expect(BlastManager.isUnattended()).toBe(false);
  });

  it('nests without leaking state', () => {
    const outer = BlastManager.setUnattended(true);
    const inner = BlastManager.setUnattended(false);
    expect(BlastManager.isUnattended()).toBe(false);

    inner();
    expect(BlastManager.isUnattended()).toBe(true);

    outer();
    expect(BlastManager.isUnattended()).toBe(false);
  });
});

describe('online BLAST request guard', () => {
  it('routes every NCBI fetch in BlastManager.js through fetchWithDeadline', () => {
    const source = readSource('src/renderer/modules/BlastManager.js');
    const bareFetches = source.match(/(?<!\.)\bawait fetch\(/g) || [];
    expect(bareFetches).toHaveLength(1);
    expect(source).toMatch(/async fetchWithDeadline\(url, options = \{\}, deadline = null\)/);
  });
});

describe('call-only benchmark mode', () => {
  const ToolExecutionService = require('../../src/renderer/modules/chat/services/ToolExecutionService.js');

  it('short-circuits before dispatch for tools in the call-only set', async () => {
    const service = new ToolExecutionService({}, { callOnlyTools: new Set(['blast_search']) });
    service._dispatch = () => {
      throw new Error('Call-only tool reached dispatch');
    };
    await expect(service.execute('blast_search', {})).resolves.toMatchObject({ callOnly: true, executed: false });
  });

  it('tells the model to finish a recorded download without resubmitting optional defaults', async () => {
    const service = new ToolExecutionService({}, { callOnlyTools: new Set(['download_internet_file']) });
    const receipt = await service.execute('download_internet_file', { url: 'https://example.com/file' });
    expect(receipt.executed).toBe(false);
    expect(receipt.message).toContain('Do not retry');
    expect(receipt.message).toContain('optional defaults');
  });

  it('records execution start and failure when a tool returns { success: false }', async () => {
    const tracker = {
      currentSessionId: 'sess-1',
      recordExecutionStart: vi.fn(() => 'exec-1'),
      recordExecutionSuccess: vi.fn(),
      recordExecutionFailure: vi.fn(),
    };
    const service = new ToolExecutionService({}, { toolExecutionTracker: tracker });
    service._dispatch = async () => ({ success: false, error: 'boom' });

    const res = await service.execute('get_current_state', {});
    expect(res).toMatchObject({ success: false, error: 'boom' });
    expect(tracker.recordExecutionStart).toHaveBeenCalledWith('get_current_state', {});
    expect(tracker.recordExecutionFailure).toHaveBeenCalledWith('exec-1', expect.any(Error));
    expect(tracker.recordExecutionSuccess).not.toHaveBeenCalled();
  });
});

describe('the two BLAST benchmark tests assert on the call', () => {
  const vm = require('node:vm');
  const sharedSandbox = {
    module: { exports: {} },
    window: {},
    console: { log() {}, warn() {}, error() {}, info() {} },
    require,
    setTimeout,
    clearTimeout,
  };
  vm.createContext(sharedSandbox);
  for (const rel of [
    'src/renderer/modules/benchmark-suites/BenchmarkEvaluatorBase.js',
    'src/renderer/modules/benchmark-suites/AutomaticSimpleSuite.js',
  ]) {
    vm.runInContext(readSource(rel), sharedSandbox, { filename: rel });
  }
  const suite = new sharedSandbox.window.AutomaticSimpleSuite();
  const tests = suite.getTests();

  it('marks both long-running BLAST tests call-only and requests both DB types together', () => {
    const quickDb = tests.find(t => t.id === 'blast_auto_03');
    const currentRegion = tests.find(t => t.id === 'blast_auto_05');
    expect(quickDb?.assertCallOnly).toBe(true);
    expect(currentRegion?.assertCallOnly).toBe(true);
    expect(quickDb.expectedResult.parameters.createNucleotide).toEqual({ benchmarkDefaultValue: true });
    expect(quickDb.expectedResult.parameters.createProtein).toEqual({ benchmarkDefaultValue: true });
  });
});

describe('framework wiring for call-only mode', () => {
  const { sandbox } = loadScript('src/renderer/modules/LLMBenchmarkFramework.js');
  const LLMBenchmarkFramework = sandbox.window.LLMBenchmarkFramework;

  it('is a no-op for tests that did not opt in', () => {
    const framework = Object.create(LLMBenchmarkFramework.prototype);
    framework.chatManager = {};
    framework.applyCallOnlyMode({ id: 't', expectedResult: { tool_name: 'x' } })();
    expect(framework.chatManager.callOnlyTools).toBeUndefined();
  });

  it('registers the expected tool and restores the previous set', () => {
    const framework = Object.create(LLMBenchmarkFramework.prototype);
    framework.chatManager = {};
    const restore = framework.applyCallOnlyMode({
      id: 'blast_auto_05',
      assertCallOnly: true,
      expectedResult: { tool_name: 'blast_sequence_from_region' },
    });
    expect(framework.chatManager.callOnlyTools.has('blast_sequence_from_region')).toBe(true);
    restore();
    expect(framework.chatManager.callOnlyTools).toBeUndefined();
  });

  it('supports tool_sequence tests', () => {
    const framework = Object.create(LLMBenchmarkFramework.prototype);
    framework.chatManager = {};
    framework.applyCallOnlyMode({
      id: 'wf',
      assertCallOnly: true,
      expectedResult: { tool_sequence: ['a_tool', 'b_tool'] },
    });
    expect([...framework.chatManager.callOnlyTools]).toEqual(['a_tool', 'b_tool']);
  });
});

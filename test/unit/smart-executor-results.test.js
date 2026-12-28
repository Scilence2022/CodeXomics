import { beforeAll, describe, expect, it } from 'vitest';
import fs from 'fs';
import '../../src/shared/tool-result.js';
import path from 'path';

let SmartExecutor;

beforeAll(() => {
  const source = fs.readFileSync(path.join(process.cwd(), 'src/renderer/modules/SmartExecutor.js'), 'utf8');
  // eslint-disable-next-line no-new-func -- evaluate the renderer class without constructing its browser dependencies
  SmartExecutor = new Function('FunctionCallsOrganizer', `${source}; return SmartExecutor;`)(class {});
});

function createExecutor(resultFactory) {
  const executor = Object.create(SmartExecutor.prototype);
  executor.executeSingleTool = resultFactory;
  return executor;
}

describe('SmartExecutor result normalization', () => {
  it('preserves explicit unsuccessful outcomes in parallel execution', async () => {
    const executor = createExecutor(async tool =>
      tool.tool_name === 'select_gene' ? { success: false, error: 'Gene not found' } : { success: true, value: 'ok' }
    );

    const results = await executor.executeParallel([
      { tool_name: 'select_gene', parameters: { geneName: 'missing' } },
      { tool_name: 'get_current_state', parameters: {} },
    ]);

    expect(results[0]).toMatchObject({ success: false, result: null, error: 'Gene not found' });
    expect(results[1]).toMatchObject({ success: true, result: { success: true, value: 'ok' } });
  });

  it('preserves explicit unsuccessful outcomes in sequential execution', async () => {
    const executor = createExecutor(async () => ({ success: false, message: 'Selection failed' }));

    const [result] = await executor.executeSequential([
      { tool_name: 'select_gene', parameters: { geneName: 'missing' } },
    ]);

    expect(result).toMatchObject({ success: false, result: null, error: 'Selection failed' });
  });

  it.each(['executeParallel', 'executeSequential'])('keeps bounded diagnostics through %s', async mode => {
    const executor = createExecutor(async () => ({
      success: false, phase: 'verification', errorCode: 'CHECK_FAILED', totalIterations: 2,
      verification: { diagnostics: [{ code: 'CHECK_FAILED', gate: 'G2_mock', severity: 'fail', message: 'private' }] },
    }));
    const [result] = await executor[mode]([{ tool_name: 'test_tool', parameters: {} }]);
    expect(result.result).toBeNull();
    expect(result.diagnostic).toEqual({
      phase: 'verification', actualIterations: 2, diagnostics: [{ code: 'CHECK_FAILED', gate: 'G2_mock' }],
    });
  });

  it('preserves failure metadata in parallel and sequential execution', async () => {
    const executor = createExecutor(async tool => {
      if (tool.tool_name === 'manage_project') {
        return {
          success: false,
          error: 'Specify a non-empty query for find_files, or use action="list_files" to list all project files.',
          errorCode: 'INVALID_PROJECT_INPUT',
          phase: 'input_validation',
          sideEffectsOccurred: false,
        };
      }
      if (tool.tool_name === 'download_internet_file') {
        return {
          success: false,
          error: 'Directory is not approved',
          errorCode: 'INVALID_WORKING_DIRECTORY',
          phase: 'destination_validation',
          resolvedPath: '/private',
          sideEffectsOccurred: false,
          suggestedTools: ['get_working_directory'],
          recoverable: true,
        };
      }
      if (tool.tool_name === 'broken_tool') {
        throw Object.assign(new Error('Validation failed'), {
          errorCode: 'INVALID_PROJECT_INPUT',
          phase: 'input_validation',
          sideEffectsOccurred: false,
        });
      }
      return { success: true };
    });

    const parallelResults = await executor.executeParallel([
      { tool_name: 'manage_project', parameters: { action: 'find_files', query: '' } },
      { tool_name: 'download_internet_file', parameters: { url: 'https://example.org/a.pdf' } },
      { tool_name: 'broken_tool', parameters: {} },
    ]);
    expect(parallelResults[0]).toMatchObject({
      success: false,
      executionStatus: 'failed',
      errorCode: 'INVALID_PROJECT_INPUT',
      phase: 'input_validation',
      sideEffectsOccurred: false,
    });
    expect(parallelResults[1]).toMatchObject({
      success: false,
      executionStatus: 'failed',
      errorCode: 'INVALID_WORKING_DIRECTORY',
      phase: 'destination_validation',
      sideEffectsOccurred: false,
      diagnostic: {
        phase: 'destination_validation',
        resolvedPath: '/private',
        sideEffectsOccurred: false,
        suggestedTools: ['get_working_directory'],
        recoverable: true,
      },
    });
    expect(parallelResults[2]).toMatchObject({
      success: false,
      executionStatus: 'failed',
      errorCode: 'INVALID_PROJECT_INPUT',
      phase: 'input_validation',
      sideEffectsOccurred: false,
    });

    const sequentialResults = await executor.executeSequential([
      { tool_name: 'manage_project', parameters: { action: 'find_files', query: '' } },
      { tool_name: 'broken_tool', parameters: {} },
    ]);
    expect(sequentialResults[0]).toMatchObject({
      success: false,
      executionStatus: 'failed',
      errorCode: 'INVALID_PROJECT_INPUT',
      phase: 'input_validation',
      sideEffectsOccurred: false,
    });
    expect(sequentialResults[1]).toMatchObject({
      success: false,
      executionStatus: 'failed',
      errorCode: 'INVALID_PROJECT_INPUT',
      phase: 'input_validation',
      sideEffectsOccurred: false,
    });
  });
});

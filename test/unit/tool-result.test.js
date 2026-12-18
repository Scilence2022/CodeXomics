import { describe, expect, it, vi } from 'vitest';
import ToolResult from '../../src/shared/tool-result.js';
import Transcript from '../../src/renderer/modules/chat/services/ConversationTranscriptService.js';
import Execution from '../../src/renderer/modules/chat/services/ToolExecutionService.js';
import { ToolGateway } from '../../src/main/tool-gateway.js';

describe('tool outcomes', () => {
  it.each([0, false, '', []])('preserves raw data %j', data => {
    expect(ToolResult.normalize(data)).toEqual({ success: true, executionStatus: 'success', data });
  });

  it('preserves query fields and distinguishes job status from execution status', () => {
    const raw = Object.freeze({ success: true, status: 'failed', job: 1 });
    const result = ToolResult.normalize(raw);
    expect(result).toEqual({ ...raw, executionStatus: 'success' });
    expect(ToolResult.normalize(result)).toBe(result);
  });

  it.each([
    [null, 'failed'],
    [undefined, 'failed'],
    [{ isError: true }, 'failed'],
    [{ error: { message: 'bad input' } }, 'failed'],
    [{ ok: false }, 'failed'],
    [{ status: 'partial' }, 'partial'],
    [{ canceled: true }, 'cancelled'],
    [{ isTimeout: true }, 'timeout'],
  ])('reports %j as %s to the caller and tracker', async (raw, executionStatus) => {
    const tracker = {
      currentSessionId: 'test',
      recordExecutionStart: () => 1,
      recordExecutionSuccess: vi.fn(),
      recordExecutionFailure: vi.fn(),
    };
    const service = new Execution({}, { toolExecutionTracker: tracker });
    service._dispatch = async () => raw;
    expect(await service.execute('example', {})).toMatchObject({
      success: false,
      executionStatus,
      error: expect.anything(),
    });
    expect(tracker.recordExecutionFailure).toHaveBeenCalledTimes(1);
    expect(tracker.recordExecutionSuccess).not.toHaveBeenCalled();
  });

  it('keeps partial results in model feedback without recording a successful call', () => {
    const transcript = new Transcript(
      {},
      { sanitizeResultForLLM: value => value, normalizeToolParams: (_, params) => params }
    );
    const result = ToolResult.normalize({ status: 'partial', succeeded: 1, failed: 1 });
    const message = transcript.buildToolResultMessage({
      tool: 'run_on_tabs',
      tool_call_id: 't1',
      success: false,
      executionStatus: 'partial',
      result,
    });
    expect(JSON.parse(message.content)).toEqual(result);
    expect(transcript.getMessageToolExecutions(message)[0].success).toBe(false);
  });

  it('counts a delivered failure as a failed tab', async () => {
    const registry = new Map([['w', { window: { isDestroyed: () => false } }]]);
    const gateway = new ToolGateway({ getWindowRegistry: () => registry });
    gateway.sendToWindow = async () => ({ success: false, error: 'unavailable' });
    expect(await gateway.executeOnWindows({ toolName: 'get_current_state' })).toMatchObject({
      success: false,
      executionStatus: 'failed',
      succeeded: 0,
      failed: 1,
    });
  });
});

import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const MCPServerManager = require('../../src/renderer/modules/MCPServerManager.js');

function createManager() {
  return new MCPServerManager({
    get: (_key, fallback) => fallback,
    set: vi.fn(),
  });
}

describe('MCPServerManager Deep Gene Research status handling', () => {
  it('preserves a completed status envelope that contains a research result', async () => {
    const manager = createManager();
    manager.connections.set('deep-gene-research', { type: 'http' });
    const status = {
      taskId: 'dgr-task-1',
      status: 'completed',
      progress: 100,
      step: 'gene-research',
      result: { annotationProposal: { status: 'draft_requires_evidence' } },
    };
    manager.executeToolOnServer = vi.fn().mockResolvedValue(status);

    await expect(manager.checkTaskStatus('deep-gene-research', 'dgr-task-1')).resolves.toEqual(status);
    expect(manager.executeToolOnServer).toHaveBeenCalledWith('deep-gene-research', 'get-task-status', {
      taskId: 'dgr-task-1',
      resultMode: 'annotation',
    });
  });

  it('returns only the research result for the DGR result convenience method', async () => {
    const manager = createManager();
    manager.connections.set('deep-gene-research', { type: 'http' });
    const result = { annotationProposal: { status: 'draft_requires_evidence' } };
    manager.executeToolOnServer = vi.fn().mockResolvedValue({ status: 'completed', result });

    await expect(manager.getTaskResult('deep-gene-research', 'dgr-task-1')).resolves.toEqual(result);
  });
});

describe('MCPServerManager DGR task status records', () => {
  const wrap = payload => ({ jsonrpc: '2.0', result: { content: [{ type: 'text', text: JSON.stringify(payload) }] } });
  const failedStatus = {
    taskId: 'dgr-task-9',
    status: 'failed',
    progress: 40,
    step: 'gene-search',
    error: 'Failed after 1 attempts: Research execution failed',
  };

  it("returns a failed task's status record instead of throwing its error field", () => {
    // DGR's get-task-status reports why a run failed in `error`. Throwing it
    // made every failed run look like a broken connection and left the durable
    // workflow record active forever.
    expect(createManager().unwrapMcpToolResult(wrap(failedStatus))).toEqual(failedStatus);
  });

  it('still treats an error payload that is not a task status record as a failed call', () => {
    const manager = createManager();
    expect(() => manager.unwrapMcpToolResult(wrap({ error: 'invalid arguments' }))).toThrow('invalid arguments');
    expect(() => manager.unwrapMcpToolResult(wrap({ taskId: 'dgr-task-9', error: 'no status' }))).toThrow('no status');
    expect(() =>
      manager.unwrapMcpToolResult({
        result: { isError: true, content: [{ type: 'text', text: 'Error: Task dgr-task-9 not found' }] },
      })
    ).toThrow('Task dgr-task-9 not found');
    expect(() => manager.unwrapMcpToolResult({ error: { code: -32601, message: 'Method not found' } })).toThrow(
      'Method not found'
    );
  });

  it('reports a failed run through checkTaskStatus', async () => {
    const manager = createManager();
    manager.connections.set('deep-gene-research', { type: 'http' });
    manager.activeServers.add('deep-gene-research');
    manager._requestDgrProxy = vi.fn(async () => wrap(failedStatus));

    await expect(manager.checkTaskStatus('deep-gene-research', 'dgr-task-9')).resolves.toEqual(failedStatus);
  });

  it('connects DGR on demand before polling, fetching or cancelling a run after a restart', async () => {
    // The DGR server does not auto-connect. Before, a poll or cancel issued
    // before anyone connected it failed with "HTTP server ... not connected".
    const manager = createManager();
    const methods = [];
    manager._requestDgrProxy = vi.fn(async body => {
      methods.push(body.method === 'tools/call' ? `tools/call:${body.params.name}` : body.method);
      if (body.method === 'ping') return { jsonrpc: '2.0', result: {} };
      if (body.method === 'tools/list') return { jsonrpc: '2.0', result: { tools: [{ name: 'get-task-status' }] } };
      if (body.method === 'prompts/list') return { jsonrpc: '2.0', result: { prompts: [] } };
      if (body.params?.name === 'cancel-research-run') return wrap({ taskId: 't1', status: 'cancel_requested' });
      return wrap({ taskId: 't1', status: 'in_progress', progress: 30 });
    });

    await expect(manager.checkTaskStatus('deep-gene-research', 't1')).resolves.toMatchObject({
      status: 'in_progress',
    });
    expect(manager.activeServers.has('deep-gene-research')).toBe(true);
    await expect(
      manager.executeToolOnServer('deep-gene-research', 'cancel-research-run', { taskId: 't1' })
    ).resolves.toMatchObject({ status: 'cancel_requested' });

    expect(methods.filter(method => method === 'ping')).toHaveLength(1);
    expect(methods).toContain('tools/call:get-task-status');
    expect(methods).toContain('tools/call:cancel-research-run');
  });
});

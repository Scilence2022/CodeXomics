/* eslint-disable no-new-func */
/**
 * ChatBox polling of long-running Deep Gene Research tasks.
 *
 * Pins the behaviour of the poll loop in ChatManager:
 * - one poll in flight per task (a fixed setInterval used to stack polls
 *   behind a slow DGR response),
 * - exponential backoff, with an error budget long enough for a DGR restart,
 * - a failed run reported as failed, not as a lost connection,
 * - a completed workflow run that CodeXomics could not finalize reported with
 *   its reason instead of being retried as an unreachable server.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';

const require = createRequire(import.meta.url);
const MCPServerManager = require('../../src/renderer/modules/MCPServerManager.js');

const chatManagerSource = fs.readFileSync(path.join(process.cwd(), 'src/renderer/modules/ChatManager.js'), 'utf8');

/** Slice `[start, end)` out of ChatManager, dropping a trailing doc-comment opener. */
function sliceMethods(startMarker, endMarker) {
  const start = chatManagerSource.indexOf(startMarker);
  const end = chatManagerSource.indexOf(endMarker, start);
  if (start === -1 || end === -1) throw new Error(`Could not extract ChatManager methods at ${startMarker}`);
  return chatManagerSource.slice(start, end).replace(/ {2}\/\*\*\s*$/, '');
}

const pollMethods = sliceMethods('  rememberDirectResearchRun(taskInfo) {', '   * Create the dedicated status bubble');
const stopMethod = sliceMethods('  stopTaskPolling(taskId) {', '   * Get detailed current state information');
const PollingChatManager = new Function(`return class PollingChatManager { ${pollMethods}\n${stopMethod} };`)();

function createManager({ mcpServerManager, annotationWorkflow } = {}) {
  const manager = new PollingChatManager();
  manager.activeTasks = new Map();
  manager.taskPollIntervalMs = 5000;
  manager.taskPollMaxBackoffMs = 60000;
  manager.taskPollMaxConsecutiveErrors = 8;
  manager.mcpServerManager = mcpServerManager;
  manager.services = {
    researchProgress: { upsert: vi.fn() },
    ...(annotationWorkflow ? { annotationWorkflow } : {}),
  };
  manager.taskResumeStaggerMs = 500;
  manager.chatHistoryReady = Promise.resolve();
  manager.createTaskStatusBubble = vi.fn();
  manager.updateTaskMessage = vi.fn();
  manager.handleFailedResearchTask = vi.fn();
  manager.getFinalTaskResults = vi.fn(async () => undefined);
  manager.persistTaskOutcomeMessage = vi.fn();
  return manager;
}

function track(manager, overrides = {}) {
  const taskInfo = {
    taskId: 'dgr-task-1',
    serverId: 'deep-gene-research',
    kind: 'mcp',
    status: 'pending',
    geneSymbol: 'lysC',
    consecutiveErrors: 0,
    ...overrides,
  };
  manager.activeTasks.set(taskInfo.taskId, taskInfo);
  return taskInfo;
}

describe('ChatManager research task polling', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('uses the documented defaults', () => {
    expect(chatManagerSource).toContain('taskPollIntervalMs = 5000;');
    expect(chatManagerSource).toContain('taskPollMaxConsecutiveErrors = 8;');
    expect(chatManagerSource).not.toMatch(/setInterval\(async \(\) => \{\s*await this\.checkTaskStatus/);
  });

  it('never runs a second poll while one is still in flight', async () => {
    let release;
    const checkTaskStatus = vi.fn(
      () =>
        new Promise(resolve => {
          release = () => resolve({ taskId: 'dgr-task-1', status: 'in_progress', progress: 20 });
        })
    );
    const manager = createManager({ mcpServerManager: { checkTaskStatus } });
    const taskInfo = track(manager);

    const first = manager.runTaskPoll(taskInfo);
    await manager.runTaskPoll(taskInfo);
    await vi.advanceTimersByTimeAsync(60000);
    expect(checkTaskStatus).toHaveBeenCalledTimes(1);

    release();
    await first;
    expect(taskInfo.progress).toBe(20);
    // The next poll is scheduled only once the previous one returned.
    await vi.advanceTimersByTimeAsync(4999);
    expect(checkTaskStatus).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(checkTaskStatus).toHaveBeenCalledTimes(2);
    manager.stopTaskPolling(taskInfo.taskId);
  });

  it('backs off after consecutive failures up to the ceiling', () => {
    const manager = createManager();
    const delays = [0, 1, 2, 3, 4, 7].map(consecutiveErrors => manager.nextTaskPollDelay({ consecutiveErrors }));
    expect(delays).toEqual([5000, 10000, 20000, 40000, 60000, 60000]);
  });

  it('keeps polling through transient failures, says so in the dock, and gives up only after the budget', async () => {
    const checkTaskStatus = vi.fn(async () => {
      throw new Error('Deep Gene Research MCP returned 503 Service Unavailable');
    });
    const manager = createManager({ mcpServerManager: { checkTaskStatus } });
    const taskInfo = track(manager);

    for (let attempt = 1; attempt < 8; attempt += 1) {
      await manager.checkTaskStatus(taskInfo);
      expect(manager.activeTasks.has(taskInfo.taskId)).toBe(true);
    }
    expect(taskInfo.pollWarning).toContain('503 Service Unavailable');
    expect(taskInfo.pollWarning).toContain('retrying in 60 s');
    expect(manager.persistTaskOutcomeMessage).not.toHaveBeenCalled();

    await manager.checkTaskStatus(taskInfo);
    expect(manager.activeTasks.has(taskInfo.taskId)).toBe(false);
    expect(taskInfo.status).toBe('error');
    expect(manager.persistTaskOutcomeMessage).toHaveBeenCalledWith(
      expect.stringContaining('task status updates failed')
    );
  });

  it('clears the retry warning once the server answers again', async () => {
    const checkTaskStatus = vi
      .fn()
      .mockRejectedValueOnce(new Error('timed out'))
      .mockResolvedValueOnce({ taskId: 'dgr-task-1', status: 'in_progress', progress: 50 });
    const manager = createManager({ mcpServerManager: { checkTaskStatus } });
    const taskInfo = track(manager);

    await manager.checkTaskStatus(taskInfo);
    expect(taskInfo.pollWarning).toContain('timed out');
    await manager.checkTaskStatus(taskInfo);
    expect(taskInfo.pollWarning).toBeNull();
    expect(taskInfo.consecutiveErrors).toBe(0);
  });

  it('reports a failed DGR run as failed on the first poll, end to end through MCPServerManager', async () => {
    const mcpServerManager = new MCPServerManager({ get: (_key, fallback) => fallback, set: vi.fn() });
    mcpServerManager.connections.set('deep-gene-research', { type: 'http' });
    mcpServerManager.activeServers.add('deep-gene-research');
    mcpServerManager._requestDgrProxy = vi.fn(async () => ({
      jsonrpc: '2.0',
      result: {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              taskId: 'dgr-task-1',
              status: 'failed',
              progress: 35,
              error: 'Failed after 1 attempts: Research deadline exceeded',
            }),
          },
        ],
      },
    }));
    const manager = createManager({ mcpServerManager });
    const taskInfo = track(manager);

    await manager.checkTaskStatus(taskInfo);

    expect(taskInfo.status).toBe('failed');
    expect(taskInfo.error).toBe('Failed after 1 attempts: Research deadline exceeded');
    expect(taskInfo.consecutiveErrors).toBe(0);
    expect(manager.activeTasks.has(taskInfo.taskId)).toBe(false);
    expect(manager.handleFailedResearchTask).toHaveBeenCalledWith(taskInfo);
    expect(manager.persistTaskOutcomeMessage).not.toHaveBeenCalledWith(
      expect.stringContaining('status updates failed')
    );
  });

  function postProcessingError(stage, message) {
    const error = new Error(message);
    error.researchPostProcessing = stage;
    error.researchWorkflow = {
      taskId: 'dgr-task-1',
      status: 'completed',
      progress: 100,
      geneSymbol: 'lysC',
      changeSetStatus: stage === 'proposal' ? 'validation_failed' : undefined,
      proposalReason: stage === 'proposal' ? message : undefined,
    };
    return error;
  }

  it('finalizes a completed workflow run whose proposal failed validation, with the reason', async () => {
    const message = 'Archived DGR report dgr-task-1 has not passed citation-to-abstract validation';
    const getAnnotationResearchWorkflow = vi.fn(async () => {
      throw postProcessingError('proposal', message);
    });
    const manager = createManager({ annotationWorkflow: { getAnnotationResearchWorkflow } });
    const taskInfo = track(manager, { kind: 'workflow' });

    await manager.checkTaskStatus(taskInfo);

    expect(getAnnotationResearchWorkflow).toHaveBeenCalledTimes(1);
    expect(taskInfo.status).toBe('completed');
    expect(taskInfo.lastStatusResult.postProcessingError).toBe(message);
    expect(manager.getFinalTaskResults).toHaveBeenCalledWith(taskInfo);
    expect(manager.persistTaskOutcomeMessage).not.toHaveBeenCalled();
  });

  it('retries a failed report archive a few times before reporting it', async () => {
    const getAnnotationResearchWorkflow = vi.fn(async () => {
      throw postProcessingError('archive', 'DGR MCP request timed out after 120000 ms');
    });
    const manager = createManager({ annotationWorkflow: { getAnnotationResearchWorkflow } });
    const taskInfo = track(manager, { kind: 'workflow' });

    await manager.checkTaskStatus(taskInfo);
    await manager.checkTaskStatus(taskInfo);
    expect(manager.getFinalTaskResults).not.toHaveBeenCalled();
    expect(taskInfo.consecutiveErrors).toBe(2);

    await manager.checkTaskStatus(taskInfo);
    expect(manager.getFinalTaskResults).toHaveBeenCalledTimes(1);
    expect(taskInfo.lastStatusResult.postProcessingError).toContain('timed out');
  });

  it('still treats an untagged workflow error as a failed poll', async () => {
    const getAnnotationResearchWorkflow = vi.fn(async () => {
      throw new Error('HTTP server deep-gene-research not connected');
    });
    const manager = createManager({ annotationWorkflow: { getAnnotationResearchWorkflow } });
    const taskInfo = track(manager, { kind: 'workflow' });

    await manager.checkTaskStatus(taskInfo);

    expect(taskInfo.consecutiveErrors).toBe(1);
    expect(manager.getFinalTaskResults).not.toHaveBeenCalled();
    expect(manager.activeTasks.has(taskInfo.taskId)).toBe(true);
  });

  it('stops the scheduled poll when the task is stopped', async () => {
    const checkTaskStatus = vi.fn(async () => ({ taskId: 'dgr-task-1', status: 'in_progress' }));
    const manager = createManager({ mcpServerManager: { checkTaskStatus } });
    const taskInfo = track(manager);

    await manager.runTaskPoll(taskInfo);
    manager.stopTaskPolling(taskInfo.taskId);
    await vi.advanceTimersByTimeAsync(120000);

    expect(checkTaskStatus).toHaveBeenCalledTimes(1);
  });
});

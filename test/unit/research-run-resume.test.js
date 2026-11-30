/* eslint-disable no-new-func */
/**
 * Resuming Deep Gene Research tracking when a genome is opened.
 *
 * A research run belongs to the genome that was open when it started. The
 * ChatBox used to keep its runs in memory only, so a restart (or opening
 * another genome) lost them: workflow records stayed "in progress" in the
 * companion file, and direct runs were never fetched. These tests pin:
 * - which runs a genome resumes, and which it leaves to their caller,
 * - remembering and forgetting direct runs in the companion file,
 * - pausing the runs of a genome that is no longer open,
 * - a run DGR no longer has ending as failed instead of being retried forever.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';

const require = createRequire(import.meta.url);
const MCPServerManager = require('../../src/renderer/modules/MCPServerManager.js');

const WORKFLOW_PATH = path.join(
  process.cwd(),
  'src/renderer/modules/chat/services/AnnotationResearchWorkflowService.js'
);
const chatManagerSource = fs.readFileSync(path.join(process.cwd(), 'src/renderer/modules/ChatManager.js'), 'utf8');

function loadWorkflowService() {
  const mockWindow = {};
  new Function('window', fs.readFileSync(WORKFLOW_PATH, 'utf8'))(mockWindow);
  return mockWindow.AnnotationResearchWorkflowService;
}

/** Slice `[start, end)` out of ChatManager, dropping a trailing doc-comment opener. */
function sliceMethods(startMarker, endMarker) {
  const start = chatManagerSource.indexOf(startMarker);
  const end = chatManagerSource.indexOf(endMarker, start);
  if (start === -1 || end === -1) throw new Error(`Could not extract ChatManager methods at ${startMarker}`);
  return chatManagerSource.slice(start, end).replace(/ {2}\/\*\*\s*$/, '');
}

const trackingMethods = sliceMethods(
  '  extractDgrTaskDescriptor(resultData, toolParameters = {}) {',
  '   * Create the dedicated status bubble'
);
const stopMethod = sliceMethods('  stopTaskPolling(taskId) {', '   * Get detailed current state information');
const TrackingChatManager = new Function(`return class TrackingChatManager { ${trackingMethods}\n${stopMethod} };`)();

const GENOME_A = '/genomes/ecoli-k12.gb';
const GENOME_B = '/genomes/bsub-168.gb';

/** An in-memory stand-in for the per-genome companion files. */
function createSidecar() {
  const files = new Map();
  return {
    files,
    get: vi.fn(async (genomePath, key) => files.get(genomePath)?.[key] || {}),
    setAndForceSave: vi.fn(async (genomePath, key, value) => {
      files.set(genomePath, { ...(files.get(genomePath) || {}), [key]: structuredClone(value) });
    }),
  };
}

function createApp(sidecarManager, genomePath = GENOME_A) {
  return { loadedGenomePath: genomePath, currentAnnotations: { chr1: [{}] }, sidecarManager };
}

function workflowRecord(taskId, overrides = {}) {
  return {
    taskId,
    status: 'in_progress',
    progress: 40,
    step: 'literature_search',
    geneSymbol: 'lysC',
    target: { chromosome: 'chr1', featureId: `feature-${taskId}`, locusTag: `b-${taskId}`, featureType: 'CDS' },
    initiatedBy: 'codexomics-chatbox-workflow',
    createdAt: '2026-11-30T08:00:00.000Z',
    ...overrides,
  };
}

function createChatManager({ workflowService, mcpServerManager } = {}) {
  const manager = new TrackingChatManager();
  manager.activeTasks = new Map();
  manager.taskPollIntervalMs = 5000;
  manager.taskPollMaxBackoffMs = 60000;
  manager.taskPollMaxConsecutiveErrors = 8;
  manager.taskResumeStaggerMs = 500;
  manager.chatHistoryReady = Promise.resolve();
  manager.mcpServerManager = mcpServerManager || { checkTaskStatus: vi.fn(() => new Promise(() => {})) };
  manager.services = {
    researchProgress: { upsert: vi.fn(), dismiss: vi.fn() },
    ...(workflowService ? { annotationWorkflow: workflowService } : {}),
  };
  manager.createTaskStatusBubble = vi.fn();
  manager.updateTaskMessage = vi.fn();
  manager.handleFailedResearchTask = vi.fn();
  manager.getFinalTaskResults = vi.fn(async () => undefined);
  manager.persistTaskOutcomeMessage = vi.fn();
  return manager;
}

describe('AnnotationResearchWorkflowService resumable runs', () => {
  it('lists the in-flight runs the ChatBox started on the open genome, and nothing else', async () => {
    const Service = loadWorkflowService();
    const sidecar = createSidecar();
    sidecar.files.set(GENOME_A, {
      annotationResearchRuns: {
        running: workflowRecord('running'),
        cancelling: workflowRecord('cancelling', { status: 'cancel_requested', createdAt: '2026-11-30T07:00:00.000Z' }),
        legacy: workflowRecord('legacy', { initiatedBy: undefined, createdAt: '2026-11-30T09:00:00.000Z' }),
        done: workflowRecord('done', { status: 'completed' }),
        failed: workflowRecord('failed', { status: 'failed' }),
        external: workflowRecord('external', { initiatedBy: 'mcp:curation-agent' }),
        cli: workflowRecord('cli', { initiatedBy: 'cli:song' }),
      },
    });
    const service = new Service(createApp(sidecar), { services: {} });

    const listing = await service.listResumableResearchRuns();

    expect(listing.genomePath).toBe(GENOME_A);
    expect(listing.runs.map(run => run.taskId)).toEqual(['cancelling', 'running', 'legacy']);
    expect(listing.runs[1]).toMatchObject({
      kind: 'workflow',
      serverId: 'deep-gene-research',
      geneSymbol: 'lysC',
      status: 'in_progress',
      progress: 40,
      step: 'literature_search',
    });
  });

  it('lists nothing when no genome file is open', async () => {
    const Service = loadWorkflowService();
    const service = new Service({ currentChromosome: 'chr1', currentAnnotations: { chr1: [{}] } }, { services: {} });
    service.memoryRuns.set('chr1', { running: workflowRecord('running') });

    await expect(service.listResumableResearchRuns()).resolves.toEqual({ genomePath: null, runs: [] });
  });

  it('remembers a direct run in the companion file, so a fresh session lists it', async () => {
    const Service = loadWorkflowService();
    const sidecar = createSidecar();
    const before = new Service(createApp(sidecar), { services: {} });

    await expect(
      before.rememberDirectResearchRun(
        { taskId: 'dgr-direct-1', serverId: 'deep-gene-research', toolName: 'deep-gene-research', geneSymbol: 'thrA' },
        GENOME_A
      )
    ).resolves.toBe(true);
    expect(sidecar.files.get(GENOME_A).directResearchRuns['dgr-direct-1']).toMatchObject({
      taskId: 'dgr-direct-1',
      geneSymbol: 'thrA',
    });

    const after = new Service(createApp(sidecar), { services: {} });
    const listing = await after.listResumableResearchRuns();
    expect(listing.runs).toEqual([
      expect.objectContaining({ kind: 'mcp', taskId: 'dgr-direct-1', geneSymbol: 'thrA', status: 'pending' }),
    ]);

    await expect(after.forgetDirectResearchRun('dgr-direct-1', GENOME_A)).resolves.toBe(true);
    expect(sidecar.files.get(GENOME_A).directResearchRuns).toEqual({});
    await expect(after.listResumableResearchRuns()).resolves.toMatchObject({ runs: [] });
  });

  it('touches only the genome the direct run was started on', async () => {
    const Service = loadWorkflowService();
    const sidecar = createSidecar();
    const service = new Service(createApp(sidecar, GENOME_B), { services: {} });

    await expect(service.rememberDirectResearchRun({ taskId: 'dgr-direct-1' }, GENOME_A)).resolves.toBe(false);
    await expect(service.forgetDirectResearchRun('dgr-direct-1', GENOME_A)).resolves.toBe(false);
    expect(sidecar.setAndForceSave).not.toHaveBeenCalled();
  });

  it('refuses task ids that are not DGR task ids', async () => {
    const Service = loadWorkflowService();
    const sidecar = createSidecar();
    const service = new Service(createApp(sidecar), { services: {} });

    await expect(service.rememberDirectResearchRun({ taskId: '../../etc/passwd' }, GENOME_A)).resolves.toBe(false);
    await expect(service.rememberDirectResearchRun({ taskId: 'x'.repeat(257) }, GENOME_A)).resolves.toBe(false);
    expect(sidecar.setAndForceSave).not.toHaveBeenCalled();
  });

  it('drops expired and malformed entries instead of failing the genome', async () => {
    const Service = loadWorkflowService();
    const sidecar = createSidecar();
    const now = Date.now();
    sidecar.files.set(GENOME_A, {
      directResearchRuns: {
        fresh: { taskId: 'fresh', rememberedAt: new Date(now - 60 * 60 * 1000).toISOString() },
        stale: { taskId: 'stale', rememberedAt: new Date(now - 72 * 60 * 60 * 1000).toISOString() },
        mismatched: { taskId: 'not a task id', rememberedAt: new Date(now).toISOString() },
        undated: { taskId: 'undated' },
        junk: 'not a record',
      },
    });
    const service = new Service(createApp(sidecar), { services: {} });

    const listing = await service.listResumableResearchRuns();

    expect(listing.runs.map(run => run.taskId)).toEqual(['fresh']);
    expect(Object.keys(sidecar.files.get(GENOME_A).directResearchRuns)).toEqual(['fresh']);
  });

  it('keeps the newest entries when the list is full', async () => {
    const Service = loadWorkflowService();
    const sidecar = createSidecar();
    const service = new Service(createApp(sidecar), { services: {} });
    service.directRunLimits = Object.freeze({ entries: 2, maxAgeMs: 48 * 60 * 60 * 1000 });

    vi.useFakeTimers();
    try {
      for (const [index, taskId] of ['first', 'second', 'third'].entries()) {
        vi.setSystemTime(new Date(Date.UTC(2026, 10, 30, 8, index)));
        await service.rememberDirectResearchRun({ taskId }, GENOME_A);
      }
    } finally {
      vi.useRealTimers();
    }

    expect(Object.keys(sidecar.files.get(GENOME_A).directResearchRuns).sort()).toEqual(['second', 'third']);
  });

  describe('a run DGR no longer has', () => {
    function notFound(taskId) {
      return Object.assign(new Error(`Error: Task ${taskId} not found`), { isMcpError: true, code: 'TASK_NOT_FOUND' });
    }

    function serviceWith(record, checkTaskStatus) {
      const Service = loadWorkflowService();
      const sidecar = createSidecar();
      sidecar.files.set(GENOME_A, { annotationResearchRuns: { [record.taskId]: record } });
      const service = new Service(createApp(sidecar), { services: {}, mcpServerManager: { checkTaskStatus } });
      return { service, sidecar };
    }

    it('is recorded as failed, so it stops counting as active research', async () => {
      const { service, sidecar } = serviceWith(
        workflowRecord('gone'),
        vi.fn(async () => {
          throw notFound('gone');
        })
      );

      const response = await service.getAnnotationResearchWorkflow({ taskId: 'gone' });

      expect(response.result).toBeNull();
      expect(response.workflow.status).toBe('failed');
      expect(response.workflow.error).toContain('no longer has this task');
      const stored = sidecar.files.get(GENOME_A).annotationResearchRuns.gone;
      expect(stored).toMatchObject({ status: 'failed', remoteTaskMissingAt: expect.any(String) });
      await expect(service.listResumableResearchRuns()).resolves.toMatchObject({ runs: [] });
      const coverage = await service.getAnnotationResearchCoverageIndex();
      expect(coverage.entries[0]).toMatchObject({ coverageState: 'failed', covered: false, retryRecommended: true });
    });

    it('keeps the outcome of a run that had already finished', async () => {
      const record = workflowRecord('finished', { status: 'completed' });
      const { service, sidecar } = serviceWith(
        record,
        vi.fn(async () => {
          throw notFound('finished');
        })
      );

      await expect(service.getAnnotationResearchWorkflow({ taskId: 'finished' })).rejects.toThrow('not found');
      expect(sidecar.files.get(GENOME_A).annotationResearchRuns.finished.status).toBe('completed');
    });

    it('leaves other status failures to the retry path', async () => {
      const { service, sidecar } = serviceWith(
        workflowRecord('slow'),
        vi.fn(async () => {
          throw new Error('DGR MCP request timed out after 120000 ms');
        })
      );

      await expect(service.getAnnotationResearchWorkflow({ taskId: 'slow' })).rejects.toThrow('timed out');
      expect(sidecar.files.get(GENOME_A).annotationResearchRuns.slow.status).toBe('in_progress');
    });
  });
});

describe('MCPServerManager status of an unknown DGR task', () => {
  function managerAnswering(text) {
    const manager = new MCPServerManager({ get: (_key, fallback) => fallback, set: vi.fn() });
    manager.connections.set('deep-gene-research', { type: 'http' });
    manager.activeServers.add('deep-gene-research');
    manager._requestDgrProxy = vi.fn(async () => ({
      jsonrpc: '2.0',
      result: { isError: true, content: [{ type: 'text', text }] },
    }));
    return manager;
  }

  it('tags the not-found answer so callers can stop polling', async () => {
    const manager = managerAnswering('Error: Task dgr-gone not found');

    const error = await manager.checkTaskStatus('deep-gene-research', 'dgr-gone').catch(caught => caught);

    expect(error.message).toBe('Error: Task dgr-gone not found');
    expect(error.code).toBe('TASK_NOT_FOUND');
  });

  it('does not tag other tool errors', async () => {
    const manager = managerAnswering('Error: Task store is unavailable');

    const error = await manager.checkTaskStatus('deep-gene-research', 'dgr-gone').catch(caught => caught);

    expect(error.message).toBe('Error: Task store is unavailable');
    expect(error.code).toBeUndefined();
  });
});

describe('ChatManager research run tracking across genomes', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('remembers a direct run against the open genome, and only a direct run that is still going', () => {
    const workflowService = {
      currentGenomePath: () => GENOME_A,
      rememberDirectResearchRun: vi.fn(async () => true),
    };
    const manager = createChatManager({ workflowService });
    manager.getAllAvailableTools = undefined;

    manager.startDgrTaskPollingFromResults([
      {
        tool: 'deep-gene-research',
        result: { taskId: 'direct-1', status: 'pending' },
        parameters: { geneSymbol: 'thrA' },
      },
      {
        tool: 'start_annotation_research',
        result: { success: true, workflow: { taskId: 'workflow-1', status: 'pending', geneSymbol: 'lysC' } },
      },
      { tool: 'deep-gene-research', result: { taskId: 'direct-cached', status: 'completed' } },
    ]);

    expect(workflowService.rememberDirectResearchRun).toHaveBeenCalledTimes(1);
    expect(workflowService.rememberDirectResearchRun).toHaveBeenCalledWith(
      expect.objectContaining({ taskId: 'direct-1', geneSymbol: 'thrA', serverId: 'deep-gene-research' }),
      GENOME_A
    );
    expect(manager.activeTasks.get('workflow-1').genomePath).toBe(GENOME_A);
    for (const taskId of manager.activeTasks.keys()) manager.stopTaskPolling(taskId);
  });

  it('resumes the listed runs, spreading out their first polls', async () => {
    const checkTaskStatus = vi.fn(() => new Promise(() => {}));
    const workflowService = {
      currentGenomePath: () => GENOME_A,
      listResumableResearchRuns: vi.fn(async () => ({
        genomePath: GENOME_A,
        runs: [
          { kind: 'mcp', taskId: 'direct-1', serverId: 'deep-gene-research', geneSymbol: 'thrA', status: 'pending' },
          { kind: 'mcp', taskId: 'already-tracked', geneSymbol: 'thrB', status: 'pending' },
          { kind: 'mcp', taskId: 'direct-2', geneSymbol: 'thrC', status: 'pending', createdAt: '2026-11-30T08:00:00Z' },
        ],
      })),
    };
    const manager = createChatManager({ workflowService, mcpServerManager: { checkTaskStatus } });
    manager.activeTasks.set('already-tracked', { taskId: 'already-tracked', genomePath: GENOME_A });

    const outcome = await manager.resumeResearchTasksForLoadedGenome();

    expect(outcome).toEqual({ resumed: ['direct-1', 'direct-2'], paused: [] });
    expect(manager.activeTasks.get('direct-1')).toMatchObject({ resumed: true, genomePath: GENOME_A, kind: 'mcp' });
    expect(manager.activeTasks.get('direct-2').createdAt).toBe('2026-11-30T08:00:00Z');
    expect(manager.createTaskStatusBubble).toHaveBeenCalledTimes(2);
    expect(checkTaskStatus).toHaveBeenCalledTimes(1);
    expect(checkTaskStatus).toHaveBeenLastCalledWith('deep-gene-research', 'direct-1');
    await vi.advanceTimersByTimeAsync(500);
    expect(checkTaskStatus).toHaveBeenCalledTimes(2);
    expect(checkTaskStatus).toHaveBeenLastCalledWith('deep-gene-research', 'direct-2');
  });

  it('waits for the restored chat history before adding status bubbles', async () => {
    let restoreHistory;
    const workflowService = {
      currentGenomePath: () => GENOME_A,
      listResumableResearchRuns: vi.fn(async () => ({
        genomePath: GENOME_A,
        runs: [{ kind: 'mcp', taskId: 'direct-1', status: 'pending' }],
      })),
    };
    const manager = createChatManager({ workflowService });
    manager.chatHistoryReady = new Promise(resolve => {
      restoreHistory = resolve;
    });

    const resuming = manager.resumeResearchTasksForLoadedGenome();
    await vi.advanceTimersByTimeAsync(0);
    expect(workflowService.listResumableResearchRuns).not.toHaveBeenCalled();

    restoreHistory();
    await resuming;
    expect(manager.createTaskStatusBubble).toHaveBeenCalledTimes(1);
    manager.stopTaskPolling('direct-1');
  });

  it('pauses the runs of the genome that is no longer open, and keeps the rest', async () => {
    const workflowService = {
      currentGenomePath: () => GENOME_B,
      listResumableResearchRuns: vi.fn(async () => ({ genomePath: GENOME_B, runs: [] })),
    };
    const manager = createChatManager({ workflowService });
    const otherGenome = {
      taskId: 'a-run',
      kind: 'workflow',
      genomePath: GENOME_A,
      pollTimer: setTimeout(() => {}, 5000),
    };
    const thisGenome = { taskId: 'b-run', kind: 'mcp', genomePath: GENOME_B };
    const unbound = { taskId: 'free-run', kind: 'mcp', genomePath: null };
    for (const taskInfo of [otherGenome, thisGenome, unbound]) manager.activeTasks.set(taskInfo.taskId, taskInfo);

    const outcome = await manager.resumeResearchTasksForLoadedGenome();

    expect(outcome.paused).toEqual(['a-run']);
    expect([...manager.activeTasks.keys()]).toEqual(['b-run', 'free-run']);
    expect(manager.services.researchProgress.dismiss).toHaveBeenCalledWith('a-run');
    expect(otherGenome.pausedReason).toContain('ecoli-k12.gb is open again');
    expect(manager.updateTaskMessage).toHaveBeenCalledWith(otherGenome, {});
  });

  it('ignores a poll that returns after its run was paused', async () => {
    let fail;
    const checkTaskStatus = vi.fn(
      () =>
        new Promise((_resolve, reject) => {
          fail = reject;
        })
    );
    const manager = createChatManager({ mcpServerManager: { checkTaskStatus } });
    const taskInfo = { taskId: 'a-run', kind: 'mcp', genomePath: GENOME_A, consecutiveErrors: 0 };
    manager.activeTasks.set(taskInfo.taskId, taskInfo);

    const polling = manager.checkTaskStatus(taskInfo);
    manager.pauseResearchTasksForOtherGenomes(GENOME_B);
    fail(new Error('Research workflow a-run is not associated with this genome'));
    await polling;

    expect(taskInfo.consecutiveErrors).toBe(0);
    expect(manager.services.researchProgress.upsert).not.toHaveBeenCalled();
  });

  it('starts the resume only after the genome import has returned', async () => {
    const manager = createChatManager();
    manager.resumeResearchTasksForLoadedGenome = vi.fn(async () => ({ resumed: [], paused: [] }));

    manager.scheduleResearchTaskResume();
    manager.scheduleResearchTaskResume();
    expect(manager.resumeResearchTasksForLoadedGenome).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(0);
    expect(manager.resumeResearchTasksForLoadedGenome).toHaveBeenCalledTimes(1);
  });

  it('forgets a direct run once it has finished', async () => {
    const workflowService = { forgetDirectResearchRun: vi.fn(async () => true) };
    const checkTaskStatus = vi.fn(async () => ({ taskId: 'direct-1', status: 'completed', progress: 100 }));
    const manager = createChatManager({ workflowService, mcpServerManager: { checkTaskStatus } });
    const taskInfo = { taskId: 'direct-1', kind: 'mcp', genomePath: GENOME_A, consecutiveErrors: 0 };
    manager.activeTasks.set(taskInfo.taskId, taskInfo);

    await manager.checkTaskStatus(taskInfo);

    expect(workflowService.forgetDirectResearchRun).toHaveBeenCalledWith('direct-1', GENOME_A);
    expect(manager.getFinalTaskResults).toHaveBeenCalledWith(taskInfo);
  });

  it('keeps a direct run remembered when polling gives up, so a later open retries it', async () => {
    const workflowService = { forgetDirectResearchRun: vi.fn(async () => true) };
    const checkTaskStatus = vi.fn(async () => {
      throw new Error('connect ECONNREFUSED 127.0.0.1:3000');
    });
    const manager = createChatManager({ workflowService, mcpServerManager: { checkTaskStatus } });
    const taskInfo = { taskId: 'direct-1', kind: 'mcp', genomePath: GENOME_A, consecutiveErrors: 7 };
    manager.activeTasks.set(taskInfo.taskId, taskInfo);

    await manager.checkTaskStatus(taskInfo);

    expect(manager.activeTasks.has('direct-1')).toBe(false);
    expect(workflowService.forgetDirectResearchRun).not.toHaveBeenCalled();
  });

  it('ends a direct run DGR no longer has on the first answer', async () => {
    const workflowService = { forgetDirectResearchRun: vi.fn(async () => true) };
    const checkTaskStatus = vi.fn(async () => {
      throw Object.assign(new Error('Error: Task direct-1 not found'), { code: 'TASK_NOT_FOUND' });
    });
    const manager = createChatManager({ workflowService, mcpServerManager: { checkTaskStatus } });
    const taskInfo = { taskId: 'direct-1', kind: 'mcp', genomePath: GENOME_A, consecutiveErrors: 0 };
    manager.activeTasks.set(taskInfo.taskId, taskInfo);

    await manager.checkTaskStatus(taskInfo);

    expect(taskInfo.status).toBe('failed');
    expect(taskInfo.error).toContain('no longer has this task');
    expect(taskInfo.consecutiveErrors).toBe(0);
    expect(manager.activeTasks.has('direct-1')).toBe(false);
    expect(workflowService.forgetDirectResearchRun).toHaveBeenCalledWith('direct-1', GENOME_A);
    expect(manager.handleFailedResearchTask).toHaveBeenCalledWith(taskInfo);
    expect(manager.persistTaskOutcomeMessage).not.toHaveBeenCalled();
  });

  it('carries a direct run across a restart end to end', async () => {
    const Service = loadWorkflowService();
    const sidecar = createSidecar();

    // Before the restart: the run is submitted and remembered.
    const firstSession = createChatManager({ workflowService: new Service(createApp(sidecar), { services: {} }) });
    firstSession.startDgrTaskPollingFromResults([
      {
        tool: 'deep-gene-research',
        result: { taskId: 'dgr-direct-9', status: 'pending' },
        parameters: { geneSymbol: 'aroG' },
      },
    ]);
    firstSession.stopTaskPolling('dgr-direct-9');
    await vi.waitFor(() => expect(sidecar.files.get(GENOME_A)?.directResearchRuns?.['dgr-direct-9']).toBeTruthy());

    // After the restart: opening the genome resumes it, and finishing forgets it.
    const checkTaskStatus = vi.fn(async () => ({ taskId: 'dgr-direct-9', status: 'completed', progress: 100 }));
    const secondSession = createChatManager({
      workflowService: new Service(createApp(sidecar), { services: {} }),
      mcpServerManager: { checkTaskStatus },
    });

    const outcome = await secondSession.resumeResearchTasksForLoadedGenome();

    expect(outcome.resumed).toEqual(['dgr-direct-9']);
    await vi.waitFor(() => expect(secondSession.getFinalTaskResults).toHaveBeenCalledTimes(1));
    expect(secondSession.getFinalTaskResults.mock.calls[0][0]).toMatchObject({
      taskId: 'dgr-direct-9',
      geneSymbol: 'aroG',
    });
    await vi.waitFor(() => expect(sidecar.files.get(GENOME_A).directResearchRuns).toEqual({}));
  });
});

describe('genome import hook', () => {
  it('schedules the resume when a genome file has loaded', () => {
    const fileManagerSource = fs.readFileSync(path.join(process.cwd(), 'src/renderer/modules/FileManager.js'), 'utf8');
    const hook = fileManagerSource.indexOf('browser.chatManager?.scheduleResearchTaskResume?.()');
    const success = fileManagerSource.indexOf("return { success: true, status: 'loaded', filePath, warnings };");
    expect(hook).toBeGreaterThan(-1);
    expect(success).toBeGreaterThan(hook);
    expect(fileManagerSource.slice(hook - 200, hook)).toContain('if (isGenome)');
  });
});

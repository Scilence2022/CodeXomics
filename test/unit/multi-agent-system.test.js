/* eslint-disable no-new-func */
/**
 * Comprehensive regression tests for the CodeXomics Multi-Agent System:
 * - Single idempotent startup & full agent toolMapping initialization
 * - No stale execution caching for mutable tools or repeated state reads
 * - Single terminal dispatch on tool failures (no local fallback / event retry / outer double-run)
 * - AbortSignal & executionContext propagation across ToolExecutionService, ToolExecutionQueue, SmartExecutor
 * - CoordinatorAgent & WorkflowEngine (DAG topological sort, cycle rejection, failure, timeout, abort, nested tool guard)
 * - Coordination YAML manifest schema alignment & ToolCapabilityPolicy categories
 */
import ToolResult from '../../src/shared/tool-result.js';
import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import vm from 'vm';

const ROOT = process.cwd();

function loadAgentRuntime(windowOverrides = {}) {
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    performance,
    Date,
    Math,
    JSON,
    Map,
    Set,
    Array,
    Object,
    Promise,
    Error,
    TypeError,
    Number,
    String,
    Boolean,
    RegExp,
    AbortController,
    DOMException,
    EventTarget,
    CustomEvent,
    structuredClone,
    window: { ToolResult, ...windowOverrides },
    globalThis: null,
  };
  sandbox.globalThis = sandbox;
  sandbox.window.console = console;

  const files = [
    'src/renderer/modules/Agents/AgentBase.js',
    'src/renderer/modules/Agents/NavigationAgent.js',
    'src/renderer/modules/Agents/AnalysisAgent.js',
    'src/renderer/modules/Agents/DataAgent.js',
    'src/renderer/modules/Agents/ExternalAgent.js',
    'src/renderer/modules/Agents/PluginAgent.js',
    'src/renderer/modules/Agents/DeepResearchAgent.js',
    'src/renderer/modules/Agents/CoordinatorAgent.js',
    'src/renderer/modules/MultiAgentSystem.js',
    'src/renderer/modules/chat/services/ToolExecutionService.js',
    'src/renderer/modules/chat/services/ToolExecutionQueue.js',
    'src/renderer/modules/chat/services/ToolCapabilityPolicy.js',
    'src/renderer/modules/FunctionCallsOrganizer.js',
    'src/renderer/modules/SmartExecutor.js',
  ];

  const context = vm.createContext(sandbox);
  for (const rel of files) {
    const abs = path.join(ROOT, rel);
    const code = fs.readFileSync(abs, 'utf8');
    vm.runInContext(code, context, { filename: abs });
  }

  const exports = vm.runInContext(
    `({
      AgentBase,
      NavigationAgent,
      AnalysisAgent,
      DataAgent,
      ExternalAgent,
      PluginAgent,
      DeepResearchAgent,
      CoordinatorAgent,
      WorkflowEngine,
      MultiAgentSystem,
      ToolExecutionService,
      ToolExecutionQueue,
      ToolCapabilityPolicy,
      SmartExecutor,
    })`,
    context
  );

  return {
    ...exports,
    window: context.window,
  };
}

function createHarness(runtime, options = {}) {
  const configData = {
    multiAgentSettings: options.multiAgentSettings || {},
  };
  const configManager = {
    get: (key, fallback) => (key in configData ? configData[key] : fallback),
  };

  const app = {
    genomeBrowser: {
      toggleTrack: vi.fn(async (trackName, visible) => ({ success: true, trackName, visible })),
      getCurrentState: vi.fn(async () => ({ chromosome: 'chr1', start: 1, end: 1000 })),
    },
    navigationManager: {
      navigateToPosition: vi.fn(async () => ({ success: true })),
    },
    sequenceManager: {},
    dataManager: {},
    apiManager: {},
    pluginManager: {},
    ...(options.app || {}),
  };

  const chatManager = {
    app,
    configManager,
    agentSystemEnabled: true,
    multiAgentSystem: null,
    services: {
      file: {},
      annotation: {},
      blast: {},
      protein: {},
      analysis: {},
      primer: {},
      ...(options.services || {}),
    },
    conversationState: options.conversationState || { isProcessing: false },
    lastSystemPromptMetadata: options.lastSystemPromptMetadata || { selectedTools: [] },
    dynamicTools: options.dynamicTools || null,
    isRetrievalOnlyToolName:
      options.isRetrievalOnlyToolName ||
      (name => /^(?:get|list|search|find|calc|calculate|compute|count|describe|inspect|read|detect)_/.test(name)),
    ...(options.chatOverrides || {}),
  };

  const service = new runtime.ToolExecutionService(app, chatManager);
  chatManager.executeToolByName =
    options.executeToolByName || ((toolName, params, execOpts) => service.execute(toolName, params, execOpts));

  const mas = new runtime.MultiAgentSystem(chatManager, configManager);
  chatManager.multiAgentSystem = mas;

  return { app, configManager, chatManager, service, mas };
}

describe('MultiAgentSystem & Agent Runtime Regression Suite', () => {
  const activeSystems = [];

  afterEach(async () => {
    while (activeSystems.length) {
      const mas = activeSystems.pop();
      await mas.shutdown();
    }
    vi.restoreAllMocks();
  });

  describe('Startup, initialization idempotency, and per-agent settings', () => {
    it('initializes all 7 agents once and populates toolMapping for every mapping-based agent', async () => {
      const runtime = loadAgentRuntime();
      const { mas } = createHarness(runtime);
      activeSystems.push(mas);

      // Call initialize() concurrently to verify single-flight startup
      await Promise.all([mas.initialize(), mas.initialize()]);

      expect(mas.isInitialized).toBe(true);
      expect(mas.agents.size).toBe(7);

      const expectedMappingAgents = [
        'AnalysisAgent',
        'DataAgent',
        'ExternalAgent',
        'PluginAgent',
        'DeepResearchAgent',
        'CoordinatorAgent',
      ];
      for (const name of expectedMappingAgents) {
        const agent = mas.getAgent(name);
        expect(agent).toBeTruthy();
        expect(agent.isActive).toBe(true);
        expect(agent.toolMapping.size).toBeGreaterThan(0);
      }

      const nav = mas.getAgent('NavigationAgent');
      expect(nav.isActive).toBe(true);
      expect(nav.capabilities.length).toBeGreaterThan(0);

      // Verify metrics only increment once per execution (no duplicate listener binding)
      const result = await mas.executeTool('get_agent_status', { agentName: 'navigation' });
      expect(result.handled).toBe(true);
      expect(result.success).toBe(true);
      const metrics = mas.executionMetrics.get('CoordinatorAgent:get_agent_status');
      expect(metrics.totalExecutions).toBe(1);
    });

    it('applies saved per-agent disabled toggles on startup even without MultiAgentSettingsManager UI', async () => {
      const runtime = loadAgentRuntime();
      const { mas } = createHarness(runtime, {
        multiAgentSettings: { agentNavigationEnabled: false },
      });
      activeSystems.push(mas);
      await mas.initialize();

      expect(mas.getAgent('NavigationAgent')._enabledBySettings).toBe(false);
      expect(mas.getAgent('AnalysisAgent')._enabledBySettings).toBe(true);
      expect(mas.getAgentForTool('toggle_track', { trackName: 'genes', visible: true })).toBeNull();
    });

    it('shuts down cleanly, clearing intervals and agent registries', async () => {
      const runtime = loadAgentRuntime();
      const { mas } = createHarness(runtime);
      await mas.initialize();
      expect(mas._perfMonitorInterval).not.toBeNull();
      expect(mas._resourceMonitorInterval).not.toBeNull();

      await mas.shutdown();
      expect(mas.isInitialized).toBe(false);
      expect(mas._perfMonitorInterval).toBeNull();
      expect(mas._resourceMonitorInterval).toBeNull();
      expect(mas.agents.size).toBe(0);
    });
  });

  describe('No stale execution caching and single terminal failure handling', () => {
    it('executes consecutive identical toggle_track calls twice instead of returning a cached result', async () => {
      const runtime = loadAgentRuntime();
      const toggleTrack = vi.fn(async params => ({ success: true, toggled: params.trackName, count: toggleTrack.mock.calls.length }));
      const { mas, service } = createHarness(runtime, {
        chatOverrides: { toggleTrack },
      });
      activeSystems.push(mas);
      await mas.initialize();

      const first = await service.execute('toggle_track', { trackName: 'genes', action: 'toggle' });
      const second = await service.execute('toggle_track', { trackName: 'genes', action: 'toggle' });

      expect(toggleTrack).toHaveBeenCalledTimes(2);
      expect(first.count).toBe(1);
      expect(second.count).toBe(2);
    });

    it('does not fall back or re-run when the authoritative handler throws an error', async () => {
      const runtime = loadAgentRuntime();
      const failingGc = vi.fn(async () => {
        throw new Error('Sequence parser boom');
      });
      const { mas, service } = createHarness(runtime, {
        chatOverrides: { calculateGcContent: failingGc },
      });
      activeSystems.push(mas);
      await mas.initialize();

      const analysisAgent = mas.getAgent('AnalysisAgent');
      const localSpy = vi.spyOn(analysisAgent, '_performLocalExecution');

      await expect(service.execute('calculate_gc_content', { sequence: 'ATGC' })).rejects.toThrow(
        'Sequence parser boom'
      );
      expect(failingGc).toHaveBeenCalledTimes(1);
      expect(localSpy).not.toHaveBeenCalled();

      const metrics = mas.executionMetrics.get('AnalysisAgent:calculate_gc_content');
      expect(metrics.totalExecutions).toBe(1);
      expect(metrics.failedExecutions).toBe(1);
      expect(analysisAgent.resourceUsage.cpu).toBe(0);
    });

    it('treats explicit { success: false } tool responses as terminal without double dispatch', async () => {
      const runtime = loadAgentRuntime();
      const gcFailure = vi.fn(async () => ({ success: false, error: 'Empty sequence' }));
      const { mas, service } = createHarness(runtime, {
        chatOverrides: { calculateGcContent: gcFailure },
      });
      activeSystems.push(mas);
      await mas.initialize();

      const result = await service.execute('calculate_gc_content', { sequence: '' });
      expect(result).toEqual({ success: false, executionStatus: 'failed', error: 'Empty sequence' });
      expect(gcFailure).toHaveBeenCalledTimes(1);
      expect(mas.executionMetrics.get('AnalysisAgent:calculate_gc_content').failedExecutions).toBe(1);
    });

    it('allows concurrent executions of the same tool name without false recursion blocking', async () => {
      const runtime = loadAgentRuntime();
      const seen = [];
      const gcHandler = vi.fn(async params => {
        seen.push(params.sequence);
        await new Promise(resolve => setTimeout(resolve, 15));
        return { success: true, sequence: params.sequence };
      });
      const { mas, service } = createHarness(runtime, {
        chatOverrides: { calculateGcContent: gcHandler },
      });
      activeSystems.push(mas);
      await mas.initialize();

      const [r1, r2] = await Promise.all([
        service.execute('calculate_gc_content', { sequence: 'AAAA' }),
        service.execute('calculate_gc_content', { sequence: 'CCCC' }),
      ]);

      expect(r1).toEqual({ success: true, executionStatus: 'success', sequence: 'AAAA' });
      expect(r2).toEqual({ success: true, executionStatus: 'success', sequence: 'CCCC' });
      expect(gcHandler).toHaveBeenCalledTimes(2);
      expect(service.activeAgentExecutions.size).toBe(0);
    });

    it('never drops agent resourceUsage below zero if scaled down mid-task', async () => {
      const runtime = loadAgentRuntime();
      const { mas, service } = createHarness(runtime, {
        chatOverrides: {
          calculateGcContent: vi.fn(async () => {
            mas.getAgent('AnalysisAgent').scaleDownResourceUsage('cpu');
            return { success: true, gc: 50 };
          }),
        },
      });
      activeSystems.push(mas);
      await mas.initialize();
      const agentRef = mas.getAgent('AnalysisAgent');

      await service.execute('calculate_gc_content', { sequence: 'ATGC' });
      expect(agentRef.resourceUsage.cpu).toBe(0);
      expect(agentRef.resourceUsage.memory).toBe(0);
    });
  });

  describe('Cancellation and executionContext propagation', () => {
    it('propagates AbortSignal and executionContext through MultiAgentSystem and aborts before dispatch', async () => {
      const runtime = loadAgentRuntime();
      const received = [];
      const gcHandler = vi.fn(async params => {
        received.push(params.__executionContext);
        return { success: true, gc: 50 };
      });
      const { mas, service } = createHarness(runtime, {
        chatOverrides: { calculateGcContent: gcHandler },
      });
      activeSystems.push(mas);
      await mas.initialize();

      const ctx = { source: 'cli', requestId: 'req-42' };
      await service.execute('calculate_gc_content', { sequence: 'ATGC' }, { executionContext: ctx });
      expect(received).toEqual([ctx]);

      const controller = new AbortController();
      controller.abort(new DOMException('Cancelled by user', 'AbortError'));
      await expect(
        service.execute('calculate_gc_content', { sequence: 'ATGC' }, { signal: controller.signal })
      ).rejects.toMatchObject({ name: 'AbortError' });
      expect(gcHandler).toHaveBeenCalledTimes(1);
    });

    it('propagates abort signal and rethrows AbortError in ToolExecutionQueue and SmartExecutor', async () => {
      const runtime = loadAgentRuntime();
      const controller = new AbortController();

      const queueChat = {
        throwIfConversationAborted: ctrl => ctrl?.signal?.throwIfAborted(),
        cloneToolParameters: p => ({ ...(p || {}) }),
        resolveToolParameterReferences: p => p,
        executeToolByName: vi.fn(async (_name, _params, opts) => {
          expect(opts.signal).toBe(controller.signal);
          controller.abort(new DOMException('Aborted mid-queue', 'AbortError'));
          opts.signal.throwIfAborted();
        }),
      };

      await expect(
        runtime.ToolExecutionQueue.executePendingToolExecutionQueue(
          queueChat,
          [{ tool_name: 'get_current_state', parameters: {} }],
          [],
          { abortController: controller }
        )
      ).rejects.toMatchObject({ name: 'AbortError' });

      const controller2 = new AbortController();
      const smartChat = {
        executeToolByName: vi.fn(async (_name, _params, opts) => {
          expect(opts.signal).toBe(controller2.signal);
          throw new DOMException('Aborted mid-smart', 'AbortError');
        }),
      };
      const executor = new runtime.SmartExecutor(smartChat, {
        getFunctionCategory: () => ({ name: 'state' }),
      });

      await expect(
        executor.executeParallel([{ tool_name: 'get_current_state', parameters: {} }], controller2)
      ).rejects.toMatchObject({ name: 'AbortError' });

      await expect(
        executor.executeSequential([{ tool_name: 'get_current_state', parameters: {} }], controller2)
      ).rejects.toMatchObject({ name: 'AbortError' });
    });
  });

  describe('CoordinatorAgent & WorkflowEngine', () => {
    it('rejects cyclic dependencies, duplicate step IDs, and unknown dependency references', async () => {
      const runtime = loadAgentRuntime();
      const { mas, service } = createHarness(runtime);
      activeSystems.push(mas);
      await mas.initialize();

      const cyclic = await service.execute('create_workflow', {
        name: 'Cycle',
        steps: [
          { id: 'a', type: 'get_current_state' },
          { id: 'b', type: 'calculate_gc_content', parameters: { sequence: 'ATGC' } },
        ],
        dependencies: [
          { from: 'a', to: 'b' },
          { from: 'b', to: 'a' },
        ],
      });
      expect(cyclic.success).toBe(false);
      expect(cyclic.error).toMatch(/Cyclic/i);

      const dup = await service.execute('create_workflow', {
        name: 'Dup',
        steps: [
          { id: 'a', type: 'get_current_state' },
          { id: 'a', type: 'get_current_state' },
        ],
      });
      expect(dup.success).toBe(false);
      expect(dup.error).toMatch(/Duplicate step id/i);

      const missingRef = await service.execute('create_workflow', {
        name: 'MissingRef',
        steps: [{ id: 'a', type: 'get_current_state' }],
        dependencies: [{ from: 'a', to: 'ghost' }],
      });
      expect(missingRef.success).toBe(false);
      expect(missingRef.error).toMatch(/unknown step/i);
    });

    it('executes workflows in topological order and stops cleanly on step failure', async () => {
      const runtime = loadAgentRuntime();
      const order = [];
      const { mas, service } = createHarness(runtime, {
        chatOverrides: {
          calculateGcContent: vi.fn(async params => {
            order.push(`gc:${params.sequence}`);
            if (params.sequence === 'FAIL') return { success: false, error: 'bad seq' };
            return { success: true, gc: 50 };
          }),
          getCurrentState: vi.fn(async () => {
            order.push('state');
            return { success: true, chromosome: 'chr1' };
          }),
        },
      });
      activeSystems.push(mas);
      await mas.initialize();

      // Provide s2 before s1, with dependency s1 -> s2; topological sort must run s1 first
      const created = await service.execute('create_workflow', {
        name: 'Ordered DAG',
        steps: [
          { id: 's2', type: 'calculate_gc_content', parameters: { sequence: 'ATGC' } },
          { id: 's1', type: 'get_current_state' },
        ],
        dependencies: [{ from: 's1', to: 's2' }],
      });
      expect(created.success).toBe(true);
      expect(created.workflow.steps.map(s => s.id)).toEqual(['s1', 's2']);

      const executed = await service.execute('execute_workflow', { workflowId: created.workflow.id });
      expect(executed.success).toBe(true);
      expect(order).toEqual(['state', 'gc:ATGC']);

      // Failure in step 1 prevents step 2 from running
      order.length = 0;
      const failFlow = await service.execute('create_workflow', {
        name: 'Fail mid-way',
        steps: [
          { id: 's1', type: 'calculate_gc_content', parameters: { sequence: 'FAIL' } },
          { id: 's2', type: 'get_current_state' },
        ],
        dependencies: [{ from: 's1', to: 's2' }],
      });
      const failResult = await service.execute('execute_workflow', { workflowId: failFlow.workflow.id });
      expect(failResult.success).toBe(false);
      expect(failResult.error).toContain('bad seq');
      expect(order).toEqual(['gc:FAIL']);

      const status = await service.execute('get_workflow_status', { workflowId: failFlow.workflow.id });
      expect(status.success).toBe(true);
      expect(status.status.status).toBe('failed');
      expect(status.status.completedSteps).toBe(0);
    });

    it('aborts workflows on caller signal and times out hung steps', async () => {
      const runtime = loadAgentRuntime();
      const { mas, service } = createHarness(runtime, {
        chatOverrides: {
          calculateGcContent: vi.fn(() => new Promise(() => {})), // intentionally hung
        },
      });
      activeSystems.push(mas);
      await mas.initialize();

      const created = await service.execute('create_workflow', {
        name: 'Hung Workflow',
        steps: [{ id: 's1', type: 'calculate_gc_content', parameters: { sequence: 'ATGC' } }],
      });

      // Timeout path
      await expect(
        service.execute('execute_workflow', { workflowId: created.workflow.id, timeout: 25 })
      ).rejects.toMatchObject({ name: 'TimeoutError' });
      const timedOutStatus = await service.execute('get_workflow_status', { workflowId: created.workflow.id });
      expect(timedOutStatus.status.status).toBe('timed_out');

      // Caller abort path
      const controller = new AbortController();
      setTimeout(() => controller.abort(new DOMException('User stopped', 'AbortError')), 15);
      await expect(
        service.execute(
          'execute_workflow',
          { workflowId: created.workflow.id, timeout: 5000 },
          { signal: controller.signal }
        )
      ).rejects.toMatchObject({ name: 'AbortError' });
      const cancelledStatus = await service.execute('get_workflow_status', { workflowId: created.workflow.id });
      expect(cancelledStatus.status.status).toBe('cancelled');
    });

    it('restricts nested coordinator calls during active ChatBox turns to advertised retrieval tools only', async () => {
      const runtime = loadAgentRuntime();
      const toggleTrack = vi.fn(async () => ({ success: true }));
      const calcGc = vi.fn(async params => ({ success: true, gc: 50, ctx: params.__executionContext }));
      const { mas, service } = createHarness(runtime, {
        conversationState: { isProcessing: true },
        lastSystemPromptMetadata: {
          selectedTools: [{ name: 'calculate_gc_content' }, { name: 'toggle_track' }],
        },
        chatOverrides: { calculateGcContent: calcGc, toggleTrack },
      });
      activeSystems.push(mas);
      await mas.initialize();

      // Mutating tool must be blocked even if advertised
      const blockedMutation = await service.execute('assign_task_to_agent', {
        agentName: 'NavigationAgent',
        task: { type: 'toggle_track', parameters: { trackName: 'genes', visible: true } },
      });
      expect(blockedMutation.success).toBe(false);
      expect(blockedMutation.error).toMatch(/direct tool call/i);
      expect(toggleTrack).not.toHaveBeenCalled();

      // Unadvertised retrieval tool must be blocked
      const blockedUnadvertised = await service.execute('assign_task_to_agent', {
        agentName: 'NavigationAgent',
        task: { type: 'get_current_state', parameters: {} },
      });
      expect(blockedUnadvertised.success).toBe(false);
      expect(blockedUnadvertised.error).toMatch(/direct tool call/i);

      // Advertised retrieval tool succeeds and strips spoofed __executionContext
      const allowed = await service.execute('assign_task_to_agent', {
        agentName: 'AnalysisAgent',
        task: {
          type: 'calculate_gc_content',
          parameters: { sequence: 'ATGC', __executionContext: { source: 'spoofed' } },
        },
      });
      expect(allowed.success).toBe(true);
      expect(allowed.result.ctx).toBeUndefined();
    });

    it('supports get_agent_status for both all agents and a named specialist, plus pure-only cache_strategy', async () => {
      const runtime = loadAgentRuntime();
      const calcGc = vi.fn(async () => ({ success: true, gc: 50 }));
      const getState = vi.fn(async () => ({ success: true, chromosome: 'chr1' }));
      const { mas, service } = createHarness(runtime, {
        chatOverrides: { calculateGcContent: calcGc, getCurrentState: getState },
      });
      activeSystems.push(mas);
      await mas.initialize();

      const allStatus = await service.execute('get_agent_status', {});
      expect(allStatus.success).toBe(true);
      expect(Object.keys(allStatus.agents)).toHaveLength(7);

      const single = await service.execute('get_agent_status', { agentName: 'analysis' });
      expect(single.success).toBe(true);
      expect(single.status.name).toBe('AnalysisAgent');

      // Pure sequence computation hits cache on second call
      const c1 = await service.execute('cache_strategy', {
        task: { type: 'calculate_gc_content', parameters: { sequence: 'ATGC' } },
        cacheKey: 'k1',
      });
      const c2 = await service.execute('cache_strategy', {
        task: { type: 'calculate_gc_content', parameters: { sequence: 'ATGC' } },
        cacheKey: 'k1',
      });
      expect(c1.source).toBe('execution');
      expect(c2.source).toBe('cache');
      expect(calcGc).toHaveBeenCalledTimes(1);

      // Stateful tool never caches
      const s1 = await service.execute('cache_strategy', {
        task: { type: 'get_current_state', parameters: {} },
        cacheKey: 'k2',
      });
      const s2 = await service.execute('cache_strategy', {
        task: { type: 'get_current_state', parameters: {} },
        cacheKey: 'k2',
      });
      expect(s1.source).toBe('execution');
      expect(s2.source).toBe('execution');
      expect(getState).toHaveBeenCalledTimes(2);
    });
  });

  describe('Coordination manifest schemas and ToolCapabilityPolicy alignment', () => {
    it('matches generated registry schemas to CoordinatorAgent method parameter contracts', () => {
      const manifest = JSON.parse(
        fs.readFileSync(path.join(ROOT, 'tools_registry/generated/tool-registry-manifest.json'), 'utf8')
      );
      const byName = new Map(manifest.tools.map(t => [t.name, t]));

      expect(byName.get('coordinate_task').parameters.properties).toHaveProperty('steps');
      expect(byName.get('coordinate_task').parameters.properties).toHaveProperty('dependencies');
      expect(byName.get('create_workflow').parameters.required).toEqual(['name', 'steps']);
      expect(byName.get('execute_workflow').parameters.required).toEqual(['workflowId']);
      expect(byName.get('get_workflow_status').parameters.required).toEqual(['workflowId']);
      expect(byName.get('assign_task_to_agent').parameters.required).toEqual(['agentName', 'task']);
      expect(byName.get('assign_task_to_agent').parameters.properties.task.type).toBe('object');
      expect(byName.get('get_agent_status').parameters.required).toEqual([]);
      expect(byName.get('balance_load').parameters.required).toEqual(['taskType']);
      expect(byName.get('integrate_results').parameters.required).toEqual(['results']);
      expect(byName.get('handle_error').parameters.required).toEqual(['error']);
      expect(byName.get('retry_failed_task').parameters.properties.task.type).toBe('object');
      expect(byName.get('fallback_strategy').parameters.required).toEqual(['primaryTask', 'fallbackTasks']);
      expect(byName.get('optimize_execution').parameters.properties.task.type).toBe('object');
      expect(byName.get('cache_strategy').parameters.required).toEqual(['task', 'cacheKey']);
      expect(byName.get('parallel_execution').parameters.required).toEqual(['tasks']);
    });

    it('assigns explicit execution policies to all 15 coordination tools', () => {
      const runtime = loadAgentRuntime();
      const policy = new runtime.ToolCapabilityPolicy();

      for (const tool of ['get_workflow_status', 'get_agent_status', 'balance_load']) {
        const entry = policy.getPolicyForTool(tool);
        expect(entry.name).toBe('coordination_inspection');
        expect(entry.policy.policy).toBe('always_allowed');
      }

      for (const tool of [
        'coordinate_task',
        'decompose_task',
        'integrate_results',
        'create_workflow',
        'execute_workflow',
        'assign_task_to_agent',
        'handle_error',
        'retry_failed_task',
        'fallback_strategy',
        'optimize_execution',
        'cache_strategy',
        'parallel_execution',
      ]) {
        const entry = policy.getPolicyForTool(tool);
        expect(entry.name).toBe('coordination_execution');
        expect(entry.policy.policy).toBe('parameter_based');
      }
    });
  });

  describe('Specialist agent execution and error handling', () => {
    it('routes and isolates errors for DataAgent, ExternalAgent, PluginAgent, and DeepResearchAgent', async () => {
      const runtime = loadAgentRuntime();
      const { mas } = createHarness(runtime);
      activeSystems.push(mas);
      await mas.initialize();

      const dataAgent = mas.getAgent('DataAgent');
      const externalAgent = mas.getAgent('ExternalAgent');
      const pluginAgent = mas.getAgent('PluginAgent');
      const deepResearchAgent = mas.getAgent('DeepResearchAgent');

      // Override mapped handlers on instances to test dispatch + error propagation cleanly
      const dataOk = vi.fn(async params => ({ success: true, sequence: 'ATGC', start: params.start }));
      dataAgent.toolMapping.set('get_sequence', dataOk);
      expect(await dataAgent.executeFunction('get_sequence', { start: 1, end: 4 })).toEqual({
        success: true,
        sequence: 'ATGC',
        start: 1,
      });
      expect(dataOk).toHaveBeenCalledTimes(1);

      externalAgent.toolMapping.set('blast_search', async () => {
        throw new Error('BLAST service unreachable');
      });
      await expect(externalAgent.executeFunction('blast_search', { sequence: 'ATGC' })).rejects.toThrow(
        'BLAST service unreachable'
      );

      const pluginOk = vi.fn(async () => ({ success: true, plugins: ['p1'] }));
      pluginAgent.toolMapping.set('list_plugins', pluginOk);
      expect(await pluginAgent.executeFunction('list_plugins', {})).toEqual({ success: true, plugins: ['p1'] });

      deepResearchAgent.toolMapping.set('deep_research', async () => {
        throw new Error('Research quota exceeded');
      });
      await expect(deepResearchAgent.executeFunction('deep_research', { query: 'lacZ' })).rejects.toThrow(
        'Research quota exceeded'
      );
    });
  });
});

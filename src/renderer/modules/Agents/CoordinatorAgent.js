/**
 * CoordinatorAgent - coordination agent
 * Coordinates the work of other agents, handling complex task decomposition and result integration
 */
class CoordinatorAgent extends AgentBase {
  constructor(multiAgentSystem) {
    super(multiAgentSystem, 'coordinator', [
      'task_coordination',
      'workflow_management',
      'result_integration',
      'error_recovery',
    ]);

    this.app = multiAgentSystem.app;
    this.configManager = multiAgentSystem.configManager;
    this.memorySystem = null;
    this.workflowEngine = null;
    this.resultCache = new Map();
  }

  /**
   * Run the concrete initialization logic
   */
  async performInitialization() {
    // Ensure the app is initialized
    if (!this.app) {
      throw new Error('Application reference not available');
    }

    // Get the memory system
    this.memorySystem = this.app.memorySystem || null;
    if (!this.memorySystem) {
      console.warn('⚠️ CoordinatorAgent: MemorySystem not available, some optimization features will be disabled');
    }

    // Initialize the workflow engine
    this.workflowEngine = new WorkflowEngine(this);

    console.log(`🎯 CoordinatorAgent: Coordination tools initialized`);
  }

  registerToolMapping() {
    // Task coordination tools
    this.toolMapping.set('coordinate_task', this.coordinateTask.bind(this));
    this.toolMapping.set('decompose_task', this.decomposeTask.bind(this));
    this.toolMapping.set('integrate_results', this.integrateResults.bind(this));

    // Workflow management tools
    this.toolMapping.set('create_workflow', this.createWorkflow.bind(this));
    this.toolMapping.set('execute_workflow', this.executeWorkflow.bind(this));
    this.toolMapping.set('get_workflow_status', this.getWorkflowStatus.bind(this));

    // Agent coordination tools
    this.toolMapping.set('assign_task_to_agent', this.assignTaskToAgent.bind(this));
    this.toolMapping.set('get_agent_status', this.getAgentStatus.bind(this));
    this.toolMapping.set('balance_load', this.balanceLoad.bind(this));

    // Error recovery tools
    this.toolMapping.set('handle_error', this.handleError.bind(this));
    this.toolMapping.set('retry_failed_task', this.retryFailedTask.bind(this));
    this.toolMapping.set('fallback_strategy', this.fallbackStrategy.bind(this));

    // Performance optimization tools
    this.toolMapping.set('optimize_execution', this.optimizeExecution.bind(this));
    this.toolMapping.set('cache_strategy', this.cacheStrategy.bind(this));
    this.toolMapping.set('parallel_execution', this.parallelExecution.bind(this));

    console.log(`🎯 CoordinatorAgent: Registered ${this.toolMapping.size} coordination tools`);
  }

  // Prose is a request for a plan. Ranking can suggest tools, but it cannot
  // supply their arguments or authorize side effects.
  async decomposeTask({ task, agents = [] } = {}) {
    if (typeof task !== 'string' || !task.trim()) return { success: false, error: 'Task description required' };
    const tools = this.chatManager?.dynamicTools?.selectRelevantTools?.(task, { agentSystemEnabled: false }, 12) || [];
    const requestedAgents = Array.isArray(agents) ? agents : [];
    const allowed = new Set(requestedAgents.map(name => this.resolveAgent(name)?.name));
    const subtasks = [];
    for (const { name, description } of tools) {
      if (!allowed.size) {
        const best = this.multiAgentSystem.selectOptimalAgent(name, {}, {});
        if (best && best.agent !== this) {
          subtasks.push({ type: name, agent: best.name, description });
        }
        continue;
      }
      for (const [agentName, agent] of this.multiAgentSystem.agents) {
        if (agent === this || !agent.isActive || agent._enabledBySettings === false) continue;
        if (!allowed.has(agentName)) continue;
        if (!agent.toolMapping.has(name) && !agent.capabilities.some(cap => cap.functionName === name)) continue;
        subtasks.push({ type: name, agent: agentName, description });
        break;
      }
    }
    return {
      success: subtasks.length > 0, executed: false, task, subtasks,
      ...(subtasks.length ? { next: 'Choose the relevant tools and supply their required arguments.' }
        : { error: 'No matching enabled specialists. Specify concrete tool steps.' }),
    };
  }

  async coordinateTask(parameters = {}, strategy) {
    if (!parameters.steps) return this.decomposeTask(parameters);
    const created = await this.createWorkflow({ ...parameters, name: parameters.task || parameters.name });
    if (!created.success) return created;
    return this.executeWorkflow(
      { workflowId: created.workflow.id, parameters: parameters.parameters, timeout: parameters.timeout },
      strategy
    );
  }

  /**
   * Integrate the results
   */
  async integrateResults(parameters, strategy) {
    try {
      const { results } = parameters;

      if (!results || !Array.isArray(results)) {
        throw new Error('Results array is required');
      }

      // Sort the results by priority
      const ordered = [...results].sort((a, b) => (b.priority || 0) - (a.priority || 0));

      // Integrate the results
      const integratedResult = {
        success: results.every(result => result.success),
        data: {},
        metadata: {
          totalResults: results.length,
          successfulResults: results.filter(r => r.success).length,
          failedResults: results.filter(r => !r.success).length,
          integrationTime: Date.now(),
        },
      };

      // Merge the data
      ordered.forEach(result => {
        if (result.success && result.data) {
          Object.assign(integratedResult.data, result.data);
        }
      });

      // Handle errors
      const errors = results.filter(r => !r.success).map(r => r.error);
      if (errors.length > 0) {
        integratedResult.warnings = errors;
      }

      return {
        success: integratedResult.success,
        integratedResult,
        ...(errors.length && { error: errors.join(', ') }),
      };
    } catch (error) {
      return {
        success: false,
        error: error.message,
      };
    }
  }

  /**
   * Create a workflow
   */
  async createWorkflow(parameters, strategy) {
    try {
      const { name, steps, dependencies = [] } = parameters;

      if (!name || !steps) {
        throw new Error('Workflow name and steps are required');
      }

      const workflow = await this.workflowEngine.createWorkflow(name, steps, dependencies);

      return {
        success: true,
        workflow: {
          id: workflow.id,
          name: workflow.name,
          steps: workflow.steps,
          status: workflow.status,
        },
      };
    } catch (error) {
      return {
        success: false,
        error: error.message,
      };
    }
  }

  /**
   * Execute a workflow
   */
  async executeWorkflow(parameters, strategy) {
    try {
      const { workflowId, parameters: workflowParams = {} } = parameters;

      if (!workflowId) {
        throw new Error('Workflow ID is required');
      }

      const result = await this.workflowEngine.executeWorkflow(workflowId, workflowParams, strategy?.context, parameters.timeout);

      return {
        success: true,
        result: result,
        workflowId,
      };
    } catch (error) {
      if (error.name === 'AbortError' || error.name === 'TimeoutError') throw error;
      return {
        workflowId: parameters.workflowId,
        success: false,
        error: error.message,
      };
    }
  }

  /**
   * Get the workflow status
   */
  async getWorkflowStatus(parameters, strategy) {
    try {
      const { workflowId } = parameters;

      if (!workflowId) {
        throw new Error('Workflow ID is required');
      }

      const status = await this.workflowEngine.getWorkflowStatus(workflowId);

      return {
        success: true,
        status: status,
      };
    } catch (error) {
      return {
        success: false,
        error: error.message,
      };
    }
  }

  resolveAgent(name) {
    if (typeof name !== 'string') return null;
    const normalize = value => value.toLowerCase().replace(/[-_ ]/g, '').replace(/agent$/, '');
    return [...this.multiAgentSystem.agents.values()].find(agent => normalize(agent.name) === normalize(name));
  }

  // Every nested call, including recovery and parallel branches, uses the
  // same validation and inherits only the parent's trusted execution context.
  resolveTask(task, context = {}) {
    context.signal?.throwIfAborted();
    const { type, parameters = {}, agent: requested } = task || {};
    if (!type || typeof type !== 'string' || !parameters || typeof parameters !== 'object' || Array.isArray(parameters)) {
      throw new Error('A tool name and parameter object are required');
    }
    const agent = requested && requested !== 'auto'
      ? this.resolveAgent(requested)
      : this.multiAgentSystem.selectOptimalAgent(type, parameters, context)?.agent;
    if (!agent?.isActive || agent === this || !agent.canExecute(type, parameters).canExecute) {
      throw new Error(`No enabled specialist can execute ${type}`);
    }
    const chat = this.chatManager;
    if (chat?.conversationState?.isProcessing) {
      const advertised = chat.lastSystemPromptMetadata?.selectedTools || [];
      const isRetrieval = typeof chat.isRetrievalOnlyToolName === 'function' && chat.isRetrievalOnlyToolName(type);
      if (!advertised.some(tool => tool.name === type) || !isRetrieval) {
        throw new Error(`Use a direct tool call for ${type}. Nested calls require advertised retrieval tools.`);
      }
      const validation = chat.dynamicTools?.validateToolCall?.(type, parameters);
      if (validation && !validation.valid) throw new Error(validation.errors.join(', '));
    }
    return agent;
  }

  async executeTask(task, context = {}) {
    const agent = this.resolveTask(task, context);
    const { signal, executionContext } = context;
    const parameters = { ...task.parameters };
    delete parameters.__executionContext;
    const result = await agent.executeFunction(task.type, parameters, { signal, executionContext });
    if (window.ToolResult.status(result) !== 'success') {
      throw new Error(result?.error?.message || result?.error || result?.message || `${task.type} failed`);
    }
    return result;
  }

  async delegateWorkspaceQuestion(agentName, question, signal) {
    const chat = this.chatManager;
    const peer = chat.getDelegationPeers?.().find(agent => agent.id === agentName);
    const fixture = chat.activeTurnTarget?.collaboration;
    const turnId = chat.activeTurnTarget?.turnId;
    if (!peer || (!fixture && (!turnId || !chat.isWorkspaceChatMode())) || typeof question !== 'string' || !question.trim()) {
      throw new Error('Choose an available workspace agent and provide a question.');
    }
    const ipc = window.ipcRenderer;
    const cancel = () => ipc.invoke('workspace-chat:cancel-delegations', turnId).catch(console.warn);
    signal?.throwIfAborted();
    if (!fixture) signal?.addEventListener('abort', cancel, { once: true });
    try {
      const reply = fixture
        ? fixture.ask(agentName, question)
        : await ipc.invoke('workspace-chat:ask-agent', { id: agentName, question, turnId });
      signal?.throwIfAborted();
      // The lookup completed even when its source had no answer. Only typed
      // peer outcomes are evidence. Never infer them from arbitrary error text.
      if (!reply.answer && reply.sourceStatus) {
        return {
          success: true, agent: agentName, task: 'workspace_question',
          result: { sourceStatus: reply.sourceStatus, answer: null, terminal: true },
        };
      }
      if (!reply.answer) {
        return {
          success: false,
          agent: agentName,
          error: reply.error,
          errorCode: reply.errorCode,
          remainingAssignments: reply.remainingAssignments,
        };
      }
      return { success: true, agent: agentName, task: 'workspace_question', result: reply.answer };
    } finally {
      signal?.removeEventListener('abort', cancel);
    }
  }

  async assignTaskToAgent({ task, agentName } = {}, strategy) {
    try {
      if (!agentName) throw new Error('Agent name is required');
      if (!task || typeof task !== 'object' || Array.isArray(task)) {
        throw new Error('Task object with tool type is required');
      }
      if (task.type === 'workspace_question') {
        return await this.delegateWorkspaceQuestion(agentName, task.parameters?.question, strategy?.context?.signal);
      }
      const result = await this.executeTask({ ...task, agent: agentName }, strategy?.context);
      return { success: true, result, agent: agentName, task: task.type };
    } catch (error) {
      if (error.name === 'AbortError' || error.name === 'TimeoutError') throw error;
      return { success: false, error: error.message };
    }
  }

  /**
   * Get the agent status
   */
  async getAgentStatus(parameters = {}, strategy) {
    try {
      const { agentName } = parameters;
      const peers = this.chatManager?.getDelegationPeers?.() || [];
      const peer = peers.find(item => item.id === agentName);
      if (peer) return { success: true, agent: peer, type: 'workspace' };

      if (!agentName || agentName === 'all') {
        const agents = {};
        for (const [name, agent] of this.multiAgentSystem.agents) {
          agents[name] = {
            ...agent.getStatus(),
            enabledBySettings: agent._enabledBySettings !== false,
          };
        }
        return {
          success: true,
          agents,
          workspaceAgents: peers,
        };
      }

      const agent = this.resolveAgent(agentName);
      if (!agent) {
        throw new Error(`Agent not found: ${agentName}`);
      }

      // Fix: Use getStatus() instead of non-existent healthCheck()
      const status = {
        ...agent.getStatus(),
        enabledBySettings: agent._enabledBySettings !== false,
      };

      return {
        success: true,
        status: status,
      };
    } catch (error) {
      return {
        success: false,
        error: error.message,
      };
    }
  }

  async balanceLoad({ taskType, parameters = {} }) {
    const best = this.multiAgentSystem.getAgentForTool(taskType, parameters);
    if (!best) return { success: false, error: `No available agent for ${taskType}` };
    return { success: true, selectedAgent: best.name, score: best.score };
  }

  async handleError({ error, retryCount = 0 }) {
    const message = typeof error === 'string' ? error : error?.message;
    if (!message) return { success: false, error: 'Error details are required' };
    const retryable = /network|temporarily unavailable/i.test(message) && retryCount < 3;
    return { success: true, executed: false, recoveryStrategy: retryable ? 'retry' : 'review', message };
  }

  async retryFailedTask({ task, maxRetries = 3, backoffDelay = 1000 }, strategy) {
    if (!Number.isInteger(maxRetries) || maxRetries < 1 || maxRetries > 5 ||
      !Number.isFinite(backoffDelay) || backoffDelay < 0 || backoffDelay > 5000) {
      return { success: false, error: 'Invalid retry count or backoff delay' };
    }
    const signal = strategy?.context?.signal;
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        const result = await this.executeTask(task, strategy?.context);
        return { success: true, result, attempts: attempt };
      } catch (error) {
        if (error.name === 'AbortError' || error.name === 'TimeoutError') throw error;
        if (attempt === maxRetries || !this.chatManager?.isRetrievalOnlyToolName?.(task?.type)) {
          return { success: false, error: error.message, attempts: attempt };
        }
        await this.delay(backoffDelay * attempt, signal);
      }
    }
  }

  async fallbackStrategy({ primaryTask, fallbackTasks }, strategy) {
    if (!primaryTask || !Array.isArray(fallbackTasks)) return { success: false, error: 'Missing tasks' };
    const errors = [];
    for (const task of [primaryTask, ...fallbackTasks]) {
      try {
        const result = await this.executeTask(task, strategy?.context);
        return { success: true, result, strategy: task === primaryTask ? 'primary' : 'fallback' };
      } catch (error) {
        if (error.name === 'AbortError' || error.name === 'TimeoutError') throw error;
        errors.push(error.message);
      }
    }
    return { success: false, error: errors.join(', ') };
  }

  /**
   * Optimize execution
   */
  async optimizeExecution(parameters, strategy) {
    try {
      const { task, optimizationLevel = 'medium' } = parameters;

      if (!task) {
        throw new Error('Task is required');
      }

      const memorySystem = this.memorySystem || this.chatManager?.memorySystem || this.app?.memorySystem || null;

      // Fix: Wrap memorySystem calls in null checks
      let memoryContext = {};
      if (memorySystem) {
        try {
          memoryContext = (await memorySystem.retrieveMemoryContext(task.type, task.parameters, {})) || {};
        } catch (err) {
          console.warn('CoordinatorAgent: memorySystem.retrieveMemoryContext failed', err);
          memoryContext = {};
        }
      }

      let optimizedParameters = task.parameters;
      if (memorySystem && typeof memorySystem.optimizeParameters === 'function') {
        try {
          optimizedParameters = memorySystem.optimizeParameters(task.type, task.parameters, memoryContext);
        } catch (err) {
          console.warn('CoordinatorAgent: memorySystem.optimizeParameters failed', err);
          optimizedParameters = task.parameters;
        }
      }

      let executionPath = 'default';
      if (memorySystem && typeof memorySystem.selectExecutionPath === 'function') {
        try {
          executionPath = memorySystem.selectExecutionPath(task.type, optimizedParameters, memoryContext);
        } catch (err) {
          console.warn('CoordinatorAgent: memorySystem.selectExecutionPath failed', err);
          executionPath = 'default';
        }
      }

      return {
        success: true,
        optimization: {
          originalParameters: task.parameters,
          optimizedParameters,
          executionPath,
          optimizationLevel,
        },
      };
    } catch (error) {
      return {
        success: false,
        error: error.message,
      };
    }
  }

  async cacheStrategy({ task, cacheKey, ttl = 300000 }, strategy) {
    // Only explicitly supplied, self-contained input is reusable. Never cache
    // window state, implicit selections, failures, or mutations.
    if (!cacheKey || !Number.isFinite(ttl) || ttl <= 0) return { success: false, error: 'Invalid cache key or TTL' };
    try {
      const agent = this.resolveTask(task, strategy?.context);
      const reusable = ['reverse_complement', 'calculate_gc_content'].includes(task.type)
        && typeof task.parameters?.sequence === 'string' && task.parameters.sequence.length > 0
        && Object.keys(task.parameters).length === 1 && !strategy?.context?.executionContext;
      const key = reusable && JSON.stringify([agent.name, task.type, task.parameters, cacheKey]);
      const cached = key && this.resultCache.get(key);
      if (cached && cached.expires > Date.now()) {
        return { success: true, result: structuredClone(cached.result), source: 'cache' };
      }
      const result = await this.executeTask(task, strategy?.context);
      if (key) {
        if (this.resultCache.size >= 32) this.resultCache.delete(this.resultCache.keys().next().value);
        this.resultCache.set(key, { result: structuredClone(result), expires: Date.now() + ttl });
      }
      return { success: true, result, source: 'execution' };
    } catch (error) {
      if (error.name === 'AbortError' || error.name === 'TimeoutError') throw error;
      return { success: false, error: error.message };
    }
  }

  async parallelExecution({ tasks, maxConcurrency = 5 } = {}, strategy) {
    if (!Array.isArray(tasks) || !tasks.length || !Number.isInteger(maxConcurrency) ||
      maxConcurrency < 1 || maxConcurrency > 16) {
      return { success: false, error: 'Non-empty tasks and concurrency between 1 and 16 required' };
    }
    const successful = [];
    const failed = [];
    for (let i = 0; i < tasks.length; i += maxConcurrency) {
      strategy?.context?.signal?.throwIfAborted();
      const group = tasks.slice(i, i + maxConcurrency);
      const results = await Promise.allSettled(group.map(task => this.executeTask(task, strategy?.context)));
      for (const [index, result] of results.entries()) {
        if (result.status === 'fulfilled') successful.push(result.value);
        else if (result.reason?.name === 'AbortError' || result.reason?.name === 'TimeoutError') throw result.reason;
        else failed.push({ index: i + index, error: result.reason?.message || String(result.reason) });
      }
    }
    return {
      success: !failed.length,
      ...(failed.length && successful.length ? { executionStatus: 'partial' } : {}),
      ...(failed.length && { error: `${failed.length} task(s) failed` }),
      results: { successful, failed, total: tasks.length, successRate: successful.length / tasks.length },
    };
  }

  delay(ms, signal) {
    signal?.throwIfAborted();
    return new Promise((resolve, reject) => {
      const abort = () => {
        clearTimeout(timer);
        reject(signal.reason);
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', abort);
        resolve();
      }, ms);
      signal?.addEventListener('abort', abort, { once: true });
    });
  }
}

class WorkflowEngine {
  constructor(coordinatorAgent) {
    this.coordinatorAgent = coordinatorAgent;
    this.workflows = new Map();
  }

  createWorkflow(name, steps, dependencies = []) {
    if (typeof name !== 'string' || !name.trim()) throw new Error('Workflow name required');
    const ordered = this.topologicalSort(steps, dependencies);
    const workflow = {
      id: `workflow_${this.coordinatorAgent.generateTaskId()}`,
      name, steps: structuredClone(ordered), status: 'created', createdAt: Date.now(), completedSteps: 0,
    };
    this.workflows.set(workflow.id, workflow);
    return { ...workflow, steps: structuredClone(workflow.steps) };
  }

  getWorkflowStatus(workflowId) {
    const workflow = this.workflows.get(workflowId);
    if (!workflow) throw new Error(`Workflow not found: ${workflowId}`);
    return { ...workflow, steps: workflow.steps.length };
  }

  async executeWorkflow(workflowId, parameters = {}, context = {}, timeout = 60000) {
    const workflow = this.workflows.get(workflowId);
    if (!workflow) throw new Error(`Workflow not found: ${workflowId}`);
    if (workflow.status === 'running') throw new Error('Workflow already running');
    if (!Number.isInteger(timeout) || timeout < 1 || timeout > 60000) throw new Error('Invalid workflow timeout');
    const controller = new AbortController();
    const cancel = () => controller.abort(context.signal.reason);
    context.signal?.throwIfAborted();
    context.signal?.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(() => controller.abort(new DOMException('Workflow timed out', 'TimeoutError')), timeout);
    const active = this.coordinatorAgent.multiAgentSystem.activeWorkflows;
    Object.assign(workflow, { status: 'running', startTime: Date.now(), completedSteps: 0, error: null, endTime: null });
    active.set(workflowId, workflow);
    try {
      const steps = workflow.steps.map(step => ({ ...step, parameters: { ...parameters, ...step.parameters } }));
      const options = { signal: controller.signal, executionContext: context.executionContext };
      // Preflight the entire plan before the first call and check each step
      // again at dispatch, in case settings changed while a step was running.
      for (const step of steps) this.coordinatorAgent.resolveTask(step, options);
      const results = [];
      for (const step of steps) {
        const stepPromise = this.coordinatorAgent.executeTask(step, options);
        stepPromise.catch(() => {});
        const stepResult = await this.raceWithSignal(stepPromise, controller.signal);
        results.push(stepResult);
        controller.signal.throwIfAborted();
        workflow.completedSteps++;
      }
      workflow.status = 'completed';
      return { success: true, results, executionTime: Date.now() - workflow.startTime };
    } catch (error) {
      workflow.status =
        error.name === 'TimeoutError'
          ? 'timed_out'
          : controller.signal.aborted || error.name === 'AbortError'
            ? 'cancelled'
            : 'failed';
      workflow.error = error.message;
      throw error;
    } finally {
      clearTimeout(timer);
      context.signal?.removeEventListener('abort', cancel);
      workflow.endTime = Date.now();
      active.delete(workflowId);
    }
  }

  raceWithSignal(promise, signal) {
    if (!signal) return promise;
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
      const onAbort = () => reject(signal.reason);
      signal.addEventListener('abort', onAbort, { once: true });
      promise.then(
        value => {
          signal.removeEventListener('abort', onAbort);
          resolve(value);
        },
        error => {
          signal.removeEventListener('abort', onAbort);
          reject(error);
        }
      );
    });
  }

  // Kahn's algorithm rejects cycles and missing references before dispatch.
  topologicalSort(steps, dependencies) {
    if (!Array.isArray(steps) || !steps.length || !Array.isArray(dependencies)) throw new Error('Invalid workflow');
    const nodes = new Map();
    for (const step of steps) {
      if (typeof step?.id !== 'string' || !step.id.trim() || typeof step.type !== 'string' || !step.type.trim()) {
        throw new Error('Every step requires an id and tool type');
      }
      if (nodes.has(step.id)) throw new Error(`Duplicate step id: ${step.id}`);
      nodes.set(step.id, { step, pending: 0, next: [] });
    }
    for (const edge of dependencies) {
      const from = nodes.get(edge?.from);
      const to = nodes.get(edge?.to);
      if (!from || !to) throw new Error('Dependency refers to an unknown step');
      from.next.push(to);
      to.pending++;
    }
    const ready = [...nodes.values()].filter(node => node.pending === 0);
    for (const node of ready) {
      for (const next of node.next) if (--next.pending === 0) ready.push(next);
    }
    if (ready.length !== steps.length) throw new Error('Cyclic workflow dependencies');
    return ready.map(node => node.step);
  }
}

if (typeof window !== 'undefined') {
  window.CoordinatorAgent = CoordinatorAgent;
  window.WorkflowEngine = WorkflowEngine;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { CoordinatorAgent, WorkflowEngine };
}

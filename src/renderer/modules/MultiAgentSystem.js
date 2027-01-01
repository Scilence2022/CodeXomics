/**
 * Multi-Agent System for CodeXomics
 * Intelligent coordination of function calling across all subsystems
 */
class MultiAgentSystem {
  static DEFAULT_AGENT_TOGGLES = Object.freeze({
    agentNavigationEnabled: 'NavigationAgent',
    agentAnalysisEnabled: 'AnalysisAgent',
    agentDataEnabled: 'DataAgent',
    agentExternalEnabled: 'ExternalAgent',
    agentPluginEnabled: 'PluginAgent',
    agentDeepResearchEnabled: 'DeepResearchAgent',
    agentCoordinatorEnabled: 'CoordinatorAgent',
  });

  constructor(chatManager, configManager) {
    this.chatManager = chatManager;
    this.configManager = configManager;
    this.app = chatManager.app;

    // Agent registry
    this.agents = new Map();
    this.agentCapabilities = new Map();

    // Communication and coordination
    this.eventBus = new EventTarget();
    this.messageQueue = [];
    this.executionHistory = new Map();

    // Performance optimization
    this.executionMetrics = new Map();
    this.learningData = new Map();

    // System state
    this.isInitialized = false;
    this.activeWorkflows = new Map();
    this.resourceManager = null;

    // Timer IDs for cleanup
    this._perfMonitorInterval = null;
    this._resourceMonitorInterval = null;

    console.log('🤖 MultiAgentSystem initializing...');
    this.ready = this.start();
  }

  /**
   * Initialize the multi-agent system
   */
  initialize() {
    // The constructor and ChatManager both request startup. Share the same
    // promise, including while agents are still loading their dependencies.
    return this.ready;
  }

  async start() {
    this.initializeResourceManager();
    try {
      await this.initializeAgents();
      this.setupCommunicationProtocols();
      this.setupPerformanceMonitoring();
      this.isInitialized = true;
      this.eventBus.dispatchEvent(new CustomEvent('system-initialized', {
        detail: { agentCount: this.agents.size },
      }));
    } catch (error) {
      await this.disposeAgents();
      throw error;
    }
  }

  async initializeAgents() {
    const agents = {
      NavigationAgent, AnalysisAgent, DataAgent, ExternalAgent, PluginAgent, DeepResearchAgent, CoordinatorAgent,
    };
    for (const [name, Agent] of Object.entries(agents)) {
      const agent = new Agent(this);
      agent.name = name;
      await agent.initialize();
      this.registerAgent(name, agent);
    }
    // Preferences may have loaded before the agents existed, including in
    // renderers that do not construct the settings panel.
    const toggles =
      (typeof window !== 'undefined' && window.MultiAgentSettingsManager?.AGENT_TOGGLES) ||
      MultiAgentSystem.DEFAULT_AGENT_TOGGLES;
    const settings = this.configManager?.get?.('multiAgentSettings', {}) || {};
    for (const [key, name] of Object.entries(toggles)) {
      const agent = this.agents.get(name);
      if (agent) agent._enabledBySettings = settings[key] !== false;
    }
  }

  /**
   * Register an agent with the system
   */
  registerAgent(name, agent) {
    this.agents.set(name, agent);
    this.agentCapabilities.set(name, agent.getCapabilities());

    // Observe outcomes once. AgentBase already publishes them to the bus.
    for (const event of ['task-completed', 'task-failed']) {
      agent.on(event, data => {
        this.updateExecutionMetrics({ agent: name, functionName: data.functionName }, data.executionTime, data.success);
        this.updateLearningData(name, data);
      });
    }
    agent.on('resource-request', data => this.handleResourceRequest(name, data));

    console.log(`🤖 Agent registered: ${name} with ${agent.getCapabilities().length} capabilities`);
  }

  /**
   * Get agent by name
   */
  getAgent(name) {
    return this.agents.get(name) || null;
  }

  /**
   * Get all agents
   */
  getAllAgents() {
    return this.agents;
  }

  /**
   * Setup communication protocols between agents
   */
  setupCommunicationProtocols() {
    // Resource coordination
    this.eventBus.addEventListener('resource-available', event => {
      this.handleResourceAvailable(event.detail);
    });

    console.log('📡 Communication protocols established');
  }

  /**
   * Initialize resource management system
   */
  initializeResourceManager() {
    this.resourceManager = {
      cpu: { available: 100, allocated: 0 },
      memory: { available: 1000, allocated: 0 },
      network: { available: 100, allocated: 0 },
      cache: { available: 500, allocated: 0 },
    };

    console.log('📊 Resource manager initialized');
  }

  /**
   * Setup performance monitoring
   */
  setupPerformanceMonitoring() {
    // Monitor agent performance - store interval ID for cleanup
    this._perfMonitorInterval = setInterval(() => {
      this.updatePerformanceMetrics();
    }, 5000);

    // Monitor resource usage - store interval ID for cleanup
    this._resourceMonitorInterval = setInterval(() => {
      this.updateResourceMetrics();
    }, 2000);

    console.log('📈 Performance monitoring active');
  }

  /**
   * Execute function with intelligent agent routing
   */
  async executeFunction(functionName, parameters, context = {}) {
    return await this.executeTool(functionName, parameters, context);
  }

  /**
   * Execute tool with intelligent agent routing (alias for executeFunction)
   */
  async executeTool(functionName, parameters = {}, context = {}) {
    await this.ready;
    context.signal?.throwIfAborted();
    const startTime = performance.now();
    const selected = this.selectOptimalAgent(functionName, parameters, context);
    if (!selected) {
      return {
        handled: false, success: false, result: null, agent: null,
        executionTime: performance.now() - startTime,
        reason: `No specialized agent for ${functionName}`,
      };
    }

    // Agent selection never implies that a tool is pure. Both writes and
    // reads of mutable window state must reach the implementation every time.
    const execution = {
      ...context,
      id: this.generateExecutionId(),
      functionName, parameters, startTime, agent: selected.name,
      priority: this.calculatePriority(functionName, context),
      dependencies: this.analyzeDependencies(functionName, parameters),
    };
    try {
      const result = await selected.agent.executeFunction(functionName, parameters, execution);
      return {
        handled: true, success: result?.success !== false, result, agent: selected.name,
        executionTime: performance.now() - startTime,
      };
    } catch (error) {
      this.eventBus.dispatchEvent(new CustomEvent('execution-failed', {
        detail: { executionId: execution.id, agent: selected.name, functionName, error: error.message },
      }));
      throw error;
    }
  }

  /**
   * Select optimal agent for function execution
   */
  selectOptimalAgent(functionName, parameters = {}, context = {}) {
    if (!this.isInitialized) return null;
    const candidates = [];

    // Evaluate each agent's capability
    for (const [agentName, agent] of this.agents) {
      // Skip agents disabled via settings (Agent Settings)
      if (!agent.isActive || agent._enabledBySettings === false) {
        console.log(`🤖 Skipping disabled agent ${agentName} for ${functionName}`);
        continue;
      }

      const capability = agent.canExecute(functionName, parameters);
      if (capability.canExecute) {
        const score = this.calculateAgentScore(agentName, functionName, context);
        candidates.push({
          agent,
          name: agentName,
          capability,
          score,
        });
      }
    }

    // Sort by score and select best
    candidates.sort((a, b) => b.score - a.score);

    if (candidates.length === 0) {
      // No specialized agent can handle this tool — return null so the caller
      // (ToolExecutionService PRIORITY 3) can fall through to other priorities
      console.log(`🤖 No agent found for ${functionName}, falling through to other execution paths`);
      return null;
    }

    console.log(`🤖 Selected agent ${candidates[0].name} for ${functionName} (score: ${candidates[0].score})`);
    return candidates[0];
  }

  /**
   * Calculate agent selection score
   */
  calculateAgentScore(agentName, functionName, context) {
    let score = 0;

    // Historical performance
    const performance = this.executionMetrics.get(`${agentName}:${functionName}`);
    if (performance) {
      // Bound latency so a near-zero or failed call cannot dominate selection.
      score += performance.successRate * (80 + 20 / (1 + performance.averageTime / 1000));
    }

    // Current resource availability
    const agent = this.agents.get(agentName);
    if (agent) {
      const resourceScore = agent.getResourceAvailability();
      score += resourceScore * 50;
    }

    // Context relevance
    const contextScore = this.calculateContextRelevance(agentName, functionName, context);
    score += contextScore * 20;

    // Specialization bonus
    if (this.isSpecializedAgent(agentName, functionName)) {
      score += 100;
    }

    return score;
  }

  /**
   * Calculate priority for function execution
   */
  calculatePriority(functionName, context) {
    let priority = 5; // Default medium priority

    // High priority functions
    const highPriorityFunctions = [
      'navigate_to_position',
      'get_current_state',
      'search_features',
      'get_sequence',
      'toggle_track',
    ];

    if (highPriorityFunctions.includes(functionName)) {
      priority = 1;
    }

    // Low priority functions
    const lowPriorityFunctions = [
      'blast_search_batch',
      'batch_blast_search',
      'advanced_blast_search',
      'build_phylogenetic_tree',
    ];

    if (lowPriorityFunctions.includes(functionName)) {
      priority = 9;
    }

    // Context-based priority adjustment
    if (context.urgent) priority -= 2;
    if (context.background) priority += 2;

    return Math.max(1, Math.min(10, priority));
  }

  /**
   * Analyze function dependencies
   */
  analyzeDependencies(functionName, parameters) {
    const dependencies = [];

    // Check for data dependencies
    if (parameters.chromosome && parameters.start && parameters.end) {
      dependencies.push({
        type: 'sequence_data',
        resource: `${parameters.chromosome}:${parameters.start}-${parameters.end}`,
        required: true,
      });
    }

    // Check for external service dependencies
    if (functionName.includes('blast')) {
      dependencies.push({
        type: 'external_service',
        service: functionName.split('_')[0],
        required: true,
      });
    }

    return dependencies;
  }

  /**
   * Update execution metrics
   */
  updateExecutionMetrics(context, executionTime, success) {
    const key = `${context.agent}:${context.functionName}`;
    const metrics = this.executionMetrics.get(key) || {
      totalExecutions: 0,
      successfulExecutions: 0,
      failedExecutions: 0,
      totalTime: 0,
      averageTime: 0,
      successRate: 0,
    };

    metrics.totalExecutions++;
    metrics.totalTime += executionTime;
    metrics.averageTime = metrics.totalTime / metrics.totalExecutions;

    if (success) {
      metrics.successfulExecutions++;
    } else {
      metrics.failedExecutions++;
    }

    metrics.successRate = metrics.successfulExecutions / metrics.totalExecutions;

    this.executionMetrics.set(key, metrics);
  }

  /**
   * Update performance metrics
   */
  updatePerformanceMetrics() {
    const metrics = {
      totalAgents: this.agents.size,
      activeWorkflows: this.activeWorkflows.size,
      cacheSize: 0, // Retained for stats consumers.
      averageExecutionTime: 0,
      successRate: 0,
    };

    // Calculate averages
    let totalTime = 0;
    let totalExecutions = 0;
    let totalSuccess = 0;

    for (const [, agentMetrics] of this.executionMetrics) {
      totalTime += agentMetrics.totalTime;
      totalExecutions += agentMetrics.totalExecutions;
      totalSuccess += agentMetrics.successfulExecutions;
    }

    if (totalExecutions > 0) {
      metrics.averageExecutionTime = totalTime / totalExecutions;
      metrics.successRate = totalSuccess / totalExecutions;
    }

    // Emit metrics event
    this.eventBus.dispatchEvent(
      new CustomEvent('performance-metrics', {
        detail: metrics,
      })
    );
  }

  /**
   * Update resource metrics
   */
  updateResourceMetrics() {
    // Calculate current resource usage
    const totalAllocated = {
      cpu: 0,
      memory: 0,
      network: 0,
      cache: 0,
    };

    for (const [, agent] of this.agents) {
      const usage = agent.getResourceUsage();
      totalAllocated.cpu += usage.cpu || 0;
      totalAllocated.memory += usage.memory || 0;
      totalAllocated.network += usage.network || 0;
      totalAllocated.cache += usage.cache || 0;
    }

    this.resourceManager.cpu.allocated = totalAllocated.cpu;
    this.resourceManager.memory.allocated = totalAllocated.memory;
    this.resourceManager.network.allocated = totalAllocated.network;
    this.resourceManager.cache.allocated = totalAllocated.cache;
    this.resourceManager.allocated = totalAllocated;

    // Emit resource event
    this.eventBus.dispatchEvent(
      new CustomEvent('resource-update', {
        detail: this.resourceManager,
      })
    );
  }

  /**
   * Handle resource requests
   */
  handleResourceRequest(agentName, data) {
    const { resourceType, amount } = data || {};
    const resource = this.resourceManager?.[resourceType];
    if (!resource || !Number.isFinite(amount) || amount < 0) {
      return;
    }

    if (resource.allocated + amount <= resource.available) {
      resource.allocated += amount;

      // Notify agent of resource allocation
      const agent = this.agents.get(agentName);
      if (agent) {
        agent.onResourceAllocated(resourceType, amount);
      }
    } else {
      // Resource not available
      const agent = this.agents.get(agentName);
      if (agent) {
        agent.onResourceDenied(resourceType, amount);
      }
    }
  }

  /**
   * Handle resource availability
   */
  handleResourceAvailable({ resourceType, amount }) {
    const resource = this.resourceManager[resourceType];
    if (resource && Number.isFinite(amount) && amount > 0) {
      resource.allocated = Math.max(0, resource.allocated - amount);
    }
  }

  // Retain only bounded, non-payload metadata for routing. Tool inputs may
  // contain file contents, credentials or very large data.
  updateLearningData(agentName, data) {
    const key = `${agentName}:${data.functionName}`;
    const patterns = this.learningData.get(key) || [];
    patterns.push({ source: data.source, success: data.success });
    if (patterns.length > 100) patterns.shift();
    this.learningData.set(key, patterns);
  }

  /**
   * Generate unique execution ID
   */
  generateExecutionId() {
    return `exec_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  /**
   * Calculate context relevance for agent selection
   */
  calculateContextRelevance(agentName, functionName, context) {
    const source = context?.executionContext?.source;
    if (!source) return 0;
    const patterns = this.learningData.get(`${agentName}:${functionName}`) || [];
    const matches = patterns.filter(pattern => pattern.source === source);
    if (!matches.length) return 0;
    return matches.filter(pattern => pattern.success).length / matches.length;
  }

  /**
   * Check if agent is specialized for function
   * Fixed: Only references agents that actually exist
   */
  isSpecializedAgent(agentName, functionName) {
    // IMPORTANT: This map must be kept in sync with each agent's toolMapping/capabilities.
    // Every tool registered in an agent's registerToolMapping() or capabilities[] should be
    // listed here to ensure the +100 specialization bonus is applied during agent selection.
    // Legacy aliases (explicitly marked as "// legacy alias" in registerToolMapping) are
    // excluded since the LLM should use primary tool names.
    const specializations = {
      NavigationAgent: [
        // From capabilities[] array
        'navigate_to_position',
        'get_current_state',
        'get_current_region',
        'jump_to_gene',
        'scroll_left',
        'scroll_right',
        'zoom_in',
        'zoom_out',
        'zoom_to_gene',
        'toggle_track',
        'get_track_status',
        'bookmark_position',
        'get_bookmarks',
        'save_view_state',
        'restore_view_state',
        'navigate_to',
        'search_features',
        'find_gene_by_name',
        'find_gene',
        'pan_left',
        'pan_right',
        'switch_to_view',
        'open_new_view',
        'close_view',
        'get_chromosome_list',
        'select_gene',
        'select_sequence_region',
      ],
      AnalysisAgent: [
        // From registerToolMapping() — excluding legacy aliases
        'get_sequence',
        'translate_sequence',
        'translate_dna',
        'reverse_complement',
        'calculate_gc_content',
        'compute_gc',
        'calc_region_gc',
        'codon_usage_analysis',
        'analyze_codon_usage',
        'genome_codon_usage_analysis',
        'calculate_entropy',
        'calculate_melting_temp',
        'calculate_molecular_weight',
        'predict_promoter',
        'predict_rbs',
        'predict_terminator',
        'compare_regions',
        'find_similar_sequences',
        'find_restriction_sites',
        'virtual_digest',
        'list_restriction_enzymes',
        'simulate_gel_electrophoresis',
        'list_dna_markers',
        'get_dna_marker_info',
        'search_pattern',
        'search_sequence_motif',
        'calculate_primer_properties',
        'design_primers',
        'optimize_pcr_primers',
        'find_primer_binding_sites',
        'check_primer_dimer',
        'save_primer',
        'list_primers',
        'delete_primers',
        'add_primer_annotation',
        'list_primer_annotations',
        'clear_primer_annotations',
        'plan_cloning_strategy',
        'design_cloning_primers',
        'design_verification_primers',
        'simulate_cloning',
        'verify_cloning_construct',
        'design_and_verify_cloning',
        'domesticate_sequence',
        'optimize_diagnostic_digest',
        'run_experiment_design_workflow',
        'export_cloning_protocol',
        'list_cloning_constructs',
        'get_cloning_construct',
        'open_construct_in_tab',
        'get_coding_sequence',
        'get_upstream_region',
        'get_downstream_region',
      ],
      DataAgent: [
        // From registerToolMapping() — excluding legacy aliases (get_sequence_data, get_gene_data, import_sequence, import_annotation, import_track_data)
        'get_sequence',
        'get_gene_details',
        'get_annotation_data',
        'get_annotation',
        'get_track_data',
        'export_data',
        'export_sequence',
        'export_region',
        'export_gene_list',
        'export_track_data',
        'export_fasta_sequence',
        'export_genbank_format',
        'export_gff_annotations',
        'export_bed_format',
        'export_cds_fasta',
        'export_protein_fasta',
        'export_current_view_fasta',
        'capture_snapshot',
        'open_image_file',
        'load_genome_file',
        'load_annotation_file',
        'load_variant_file',
        'load_reads_file',
        'load_wig_tracks',
        'get_operons',
        'get_nearby_features',
        'find_intergenic_regions',
        'search_genes',
        'search_sequences',
        'search_annotations',
        'list_annotations',
        'assess_annotation_quality',
        'list_annotation_quality_candidates',
        'list_annotation_research_history',
        'get_data_statistics',
        'get_genome_summary',
        'create_annotation',
        'update_annotation',
        'merge_gene_research_report',
        'delete_annotation',
        'bulk_update_annotations',
        'get_annotation_history',
      ],
      ExternalAgent: [
        // From registerToolMapping() — excluding legacy aliases
        'blast_search',
        'blast_search_online',
        'blast_search_local',
        'blast_search_batch',
        'blast_sequence',
        'blast_protein',
        'blast_sequence_from_region',
        'blast_create_database',
        'blast_list_databases',
        'blast_delete_database',
        'blast_create_db_from_genome',
        'blast_create_protein_db_from_genome',
        'blast_create_quick_db_for_current_genome',
        'blast_filter_results',
        'blast_export_results',
        'blast_detect_sequence_type',
        'blast_validate_database',
        'blast_get_installation_status',
        'search_uniprot_database',
        'advanced_uniprot_search',
        'get_uniprot_entry',
        'uniprot_get_annotation',
        'fetch_alphafold_structure',
        'search_alphafold_structures',
        'search_alphafold_by_sequence',
        'search_pdb_structures',
        'fetch_protein_structure',
        'analyze_interpro_domains',
        'get_interpro_entry_details',
        'kegg_search',
        'kegg_get_pathway',
      ],
      PluginAgent: [
        // From registerToolMapping() — no legacy aliases
        'list_plugins',
        'get_plugin_info',
        'apply_track_preset',
        'install_plugin',
        'uninstall_plugin',
        'enable_plugin',
        'disable_plugin',
        'execute_plugin',
        'call_plugin_function',
        'get_plugin_functions',
        'create_plugin',
        'validate_plugin',
        'test_plugin',
        'search_plugins',
        'get_plugin_marketplace',
        'update_plugin',
      ],
      DeepResearchAgent: [
        // From registerToolMapping() — matches exactly
        'deep_research',
        'research_analysis',
        'synthesize_information',
        'generate_research_report',
      ],
      CoordinatorAgent: [
        // From registerToolMapping() — all tools listed
        'coordinate_task',
        'decompose_task',
        'integrate_results',
        'create_workflow',
        'execute_workflow',
        'get_workflow_status',
        'assign_task_to_agent',
        'get_agent_status',
        'balance_load',
        'handle_error',
        'retry_failed_task',
        'fallback_strategy',
        'optimize_execution',
        'cache_strategy',
        'parallel_execution',
      ],
    };

    return specializations[agentName]?.includes(functionName) || false;
  }

  /**
   * Get agent information for a specific tool
   */
  getAgentForTool(toolName, parameters = {}, context = {}) {
    const selected = this.selectOptimalAgent(toolName, parameters, context);
    if (!selected) return null;
    const { name, score, capability } = selected;
    return { name, score, capability };
  }

  /**
   * Get system statistics
   */
  getSystemStats() {
    return {
      agents: this.agents.size,
      activeWorkflows: this.activeWorkflows.size,
      cacheSize: 0, // Retained for stats consumers.
      executionMetrics: Object.fromEntries(this.executionMetrics),
      resourceUsage: this.resourceManager,
      isInitialized: this.isInitialized,
    };
  }

  /**
   * Shutdown the multi-agent system
   */
  async shutdown() {
    await this.ready;
    await this.disposeAgents();
  }

  async disposeAgents() {
    this.isInitialized = false;
    // Clear monitoring intervals to prevent timer leaks
    if (this._perfMonitorInterval) {
      clearInterval(this._perfMonitorInterval);
      this._perfMonitorInterval = null;
    }
    if (this._resourceMonitorInterval) {
      clearInterval(this._resourceMonitorInterval);
      this._resourceMonitorInterval = null;
    }

    // Stop all agents
    for (const [, agent] of this.agents) {
      await agent.shutdown();
    }

    this.agents.clear();
    this.agentCapabilities.clear();
    this.activeWorkflows.clear();
    // Clear caches
    this.executionMetrics.clear();
    this.learningData.clear();
  }
}

// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
  module.exports = MultiAgentSystem;
}

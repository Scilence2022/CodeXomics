/**
 * PluginFunctionCallsIntegrator - plugin function-call integrator
 * Ensures plugin-system features can be correctly invoked by the ChatBox LLM via function calling
 */
const IntegratorPluginCatalog =
  typeof module !== 'undefined' && module.exports
    ? require('../../shared/plugin-tool-catalog')
    : window.PluginToolCatalog;

class PluginFunctionCallsIntegrator {
  constructor(chatManager, pluginManager) {
    this.chatManager = chatManager;
    this.pluginManager = pluginManager;

    // Plugin function map

    // Initialize the plugin function map
    this.initializePluginFunctionMap();

    console.log('PluginFunctionCallsIntegrator initialized');
  }

  /**
   * Initialize the plugin function map
   */
  getCatalog() {
    const adapter = this.chatManager?.dynamicTools;
    if (adapter?.collectPluginTools && adapter?.getPluginCatalogDecision) {
      const tools = adapter.collectPluginTools();
      return { tools, diagnostics: adapter.pluginCatalogDiagnostics, collisions: adapter.pluginCollisionNames };
    }
    const mcpTools = this.chatManager?.mcpServerManager?.getAllAvailableTools?.() || [];
    const reserved = IntegratorPluginCatalog.reservePluginToolOrigins([
      ...mcpTools.map(tool => ({ ...tool, source: 'mcp' })),
      ...Object.keys(typeof window !== 'undefined' ? window.toolsRegistry || {} : {}).map(name => ({
        name,
        source: 'dynamic_registry',
      })),
    ]);
    return IntegratorPluginCatalog.collectPluginToolCatalog(this.pluginManager, reserved);
  }

  getPluginCatalogDecision(name) {
    const catalog = this.getCatalog();
    return {
      collision: catalog.collisions?.has(name) || false,
      tool: catalog.tools.find(tool => tool.name === name) || null,
    };
  }

  get pluginFunctionMap() {
    const catalog = this.getCatalog();
    return new Map(
      catalog.tools.map(tool => [
        tool.name,
        {
          name: tool.name,
          pluginId: tool.plugin_id,
          functionName: tool.name.slice(tool.plugin_id.length + 1),
          description: tool.description,
          parameters: tool.parameters,
          plugin: {
            id: tool.plugin_id,
            name: tool.plugin_name,
            version: tool.plugin_version,
            category: tool.plugin_type,
          },
          plugin_identity: tool.plugin_identity,
        },
      ])
    );
  }

  initializePluginFunctionMap() {
    return this.pluginFunctionMap;
  }

  /**
   * Check whether this is a plugin function call
   * @param {string} toolName - the tool name
   * @returns {boolean}
   */
  isPluginFunction(toolName) {
    return this.pluginFunctionMap.has(toolName);
  }

  /**
   * Execute a plugin function
   * @param {string} toolName - the tool name
   * @param {Object} parameters - the parameters
   * @returns {Promise<Object>} the execution result
   */
  async executePluginFunction(toolName, parameters, signal) {
    const functionInfo = this.pluginFunctionMap.get(toolName);
    if (!functionInfo) throw new Error(`Plugin function not available: ${toolName}`);

    try {
      console.log(`Executing plugin function: ${toolName}`);
      console.log(`Plugin: ${functionInfo.plugin.name} v${functionInfo.plugin.version}`);

      // Execute the feature through PluginManager
      const started = performance.now();
      const result = await this.pluginManager.executeFunctionByName(toolName, parameters, signal);

      console.log(`Plugin function ${toolName} completed`);

      // Wrap the result in a uniform format
      return {
        ...(globalThis.ToolResult || require('../../shared/tool-result')).normalize(result),
        result,
        plugin: functionInfo.plugin,
        functionName: toolName,
        executionTime: performance.now() - started,
      };
    } catch (error) {
      console.error(`Plugin function execution failed for ${toolName}`);
      if (['AbortError', 'TimeoutError'].includes(error.name)) throw error;
      throw new Error(`Plugin function ${toolName} failed.`);
    }
  }

  /**
   * Get the LLM system info for all plugin features
   * @returns {string} the system info string
   */
  getPluginFunctionsSystemInfo() {
    if (this.pluginFunctionMap.size === 0) {
      return 'No plugin functions available.';
    }

    let info = '';

    // Group by plugin
    const pluginGroups = new Map();
    for (const [functionName, functionInfo] of this.pluginFunctionMap) {
      const pluginId = functionInfo.pluginId;
      if (!pluginGroups.has(pluginId)) {
        pluginGroups.set(pluginId, {
          plugin: functionInfo.plugin,
          functions: [],
        });
      }
      pluginGroups.get(pluginId).functions.push({
        name: functionName,
        description: functionInfo.description,
        parameters: functionInfo.parameters,
      });
    }

    info += 'PLUGIN SYSTEM FUNCTIONS:\\n';
    info += '======================\\n';

    for (const [, group] of pluginGroups) {
      info += `\\n**${group.plugin.name}** (${group.plugin.version}):\\n`;

      for (const func of group.functions) {
        info += `- ${func.name}: ${func.description}\\n`;

        // Add parameter info
        if (func.parameters && func.parameters.properties) {
          const requiredParams = func.parameters.required || [];
          const paramList = Object.keys(func.parameters.properties)
            .map(param => (requiredParams.includes(param) ? `${param}*` : param))
            .join(', ');
          info += `  Parameters: ${paramList}\\n`;
        }
      }
    }

    info += '\nOnly the currently listed registered plugin functions are callable.\n';

    return info;
  }

  /**
   * Generate plugin function-call examples
   * @returns {Array} the array of examples
   */
  generatePluginExamples() {
    return [];
  }

  /**
   * Validate plugin function parameters
   * @param {string} toolName - the tool name
   * @param {Object} parameters - the parameters
   * @returns {boolean} the validation result
   */
  validatePluginFunctionParameters(toolName, parameters) {
    if (!this.isPluginFunction(toolName)) {
      return false;
    }

    const functionInfo = this.pluginFunctionMap.get(toolName);

    try {
      // Use PluginManager's parameter validation
      this.pluginManager.validateParameters(parameters, functionInfo.parameters);
      return true;
    } catch (error) {
      console.warn(`Plugin function parameter validation failed for ${toolName}`);
      return false;
    }
  }

  /**
   * Get the category info for a plugin feature
   * @param {string} toolName - the tool name
   * @returns {Object|null} the category info
   */
  getPluginFunctionCategory(toolName) {
    if (!this.isPluginFunction(toolName)) {
      return null;
    }

    const functionInfo = this.pluginFunctionMap.get(toolName);
    const pluginId = functionInfo.pluginId;

    // Determine the category from the plugin ID
    if (pluginId === 'genomic-analysis') {
      return {
        name: 'pluginGenomicAnalysis',
        priority: 3,
        description: 'Plugin-based genomic analysis functions',
      };
    } else if (pluginId === 'phylogenetic-analysis') {
      return {
        name: 'pluginPhylogenetic',
        priority: 4,
        description: 'Plugin-based phylogenetic analysis functions',
      };
    } else if (pluginId === 'biological-networks') {
      return {
        name: 'pluginNetworkAnalysis',
        priority: 4,
        description: 'Plugin-based biological network analysis functions',
      };
    } else if (pluginId === 'ml-analysis') {
      return {
        name: 'pluginMachineLearning',
        priority: 4,
        description: 'Plugin-based machine learning analysis functions',
      };
    }

    // Default category
    return {
      name: 'pluginGeneral',
      priority: 3,
      description: 'General plugin functions',
    };
  }

  /**
   * Refresh the plugin function map (called when the plugin system updates)
   */
  refreshPluginFunctionMap() {
    this.initializePluginFunctionMap();
    console.log('Plugin function map refreshed');
  }

  /**
   * Get plugin feature statistics
   * @returns {Object} the statistics
   */
  getPluginFunctionStats() {
    const stats = {
      totalFunctions: this.pluginFunctionMap.size,
      pluginCounts: new Map(),
      categoryStats: new Map(),
    };

    for (const [, functionInfo] of this.pluginFunctionMap) {
      const pluginId = functionInfo.pluginId;
      const category = this.getPluginFunctionCategory(functionInfo.name);

      // Count the plugins
      stats.pluginCounts.set(pluginId, (stats.pluginCounts.get(pluginId) || 0) + 1);

      // Count the categories
      if (category) {
        stats.categoryStats.set(category.name, (stats.categoryStats.get(category.name) || 0) + 1);
      }
    }

    return {
      ...stats,
      pluginCounts: Object.fromEntries(stats.pluginCounts),
      categoryStats: Object.fromEntries(stats.categoryStats),
    };
  }
}

// Export the class
if (typeof module !== 'undefined' && module.exports) {
  module.exports = PluginFunctionCallsIntegrator;
}

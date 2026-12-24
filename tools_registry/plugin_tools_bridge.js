/**
 * PluginToolsBridge - Bridge between Plugin System and Dynamic Tool Registry
 *
 * This module provides seamless integration between the PluginManagerV2 plugin system
 * and the Dynamic Tool Registry, ensuring that all installed plugins are discoverable
 * and callable through the LLM's function calling interface.
 *
 * Key responsibilities:
 * 1. Extract plugin functions from PluginManagerV2
 * 2. Convert plugin definitions to registry-compatible tool format
 * 3. Generate system prompt sections for plugin tools
 * 4. Analyze user query relevance for plugin tool selection
 */

const LegacyPluginCatalog =
  typeof module !== 'undefined' && module.exports
    ? require('../src/shared/plugin-tool-catalog')
    : window.PluginToolCatalog;

class PluginToolsBridge {
  constructor() {
    this.pluginManager = null;
    this.cachedPluginTools = null;
    this.cacheTimestamp = 0;
    this.cacheTimeout = 60000; // 1 minute cache

    // Plugin type to category mapping
    this.typeToCategory = {
      function: 'plugin_functions',
      visualization: 'plugin_visualizations',
      utility: 'plugin_utilities',
    };

    // Plugin type to priority mapping (lower = higher priority)
    this.typeToPriority = {
      utility: 2, // High priority for utility plugins
      function: 3, // Medium priority for function plugins
      visualization: 4, // Lower priority for visualization plugins
    };

    // Keyword extraction configuration
    this.keywordConfig = {
      // Extract from manifest fields
      extractFromFields: ['keywords', 'tags', 'category'],
      // Auto-generate from description
      enableDescriptionParsing: true,
      // Minimum keyword length
      minKeywordLength: 3,
      // Common stop words to exclude
      stopWords: new Set(['the', 'and', 'for', 'with', 'from', 'this', 'that', 'are', 'was', 'will']),
    };

    // Cache for extracted plugin keywords
    this.pluginKeywordsCache = new Map();

    console.log('PluginToolsBridge initialized');
  }

  /**
   * Extract keywords from plugin metadata
   * @param {string} pluginId - Plugin ID
   * @param {Object} plugin - Plugin definition
   * @returns {Array<string>} Extracted keywords
   */
  extractPluginKeywords(pluginId, plugin) {
    // Check cache first
    if (this.pluginKeywordsCache.has(pluginId)) {
      return this.pluginKeywordsCache.get(pluginId);
    }

    const keywords = new Set();

    // 1. Extract from explicitly defined keyword fields
    for (const field of this.keywordConfig.extractFromFields) {
      const value = plugin[field];
      if (Array.isArray(value)) {
        value.forEach(kw => {
          if (typeof kw === 'string' && kw.length >= this.keywordConfig.minKeywordLength) {
            keywords.add(kw.toLowerCase());
          }
        });
      } else if (typeof value === 'string') {
        if (value.length >= this.keywordConfig.minKeywordLength) {
          keywords.add(value.toLowerCase());
        }
      }
    }

    // 2. Parse plugin ID (convert kebab-case to words)
    if (pluginId) {
      const idWords = pluginId.split(/[-_]/);
      idWords.forEach(word => {
        if (
          word.length >= this.keywordConfig.minKeywordLength &&
          !this.keywordConfig.stopWords.has(word.toLowerCase())
        ) {
          keywords.add(word.toLowerCase());
        }
      });
    }

    // 3. Extract from description if enabled
    if (this.keywordConfig.enableDescriptionParsing && plugin.description) {
      const descWords = this.parseDescription(plugin.description);
      descWords.forEach(word => keywords.add(word));
    }

    // 4. Extract from plugin name
    if (plugin.name) {
      const nameWords = plugin.name.split(/\s+/);
      nameWords.forEach(word => {
        const cleaned = word.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
        if (cleaned.length >= this.keywordConfig.minKeywordLength && !this.keywordConfig.stopWords.has(cleaned)) {
          keywords.add(cleaned);
        }
      });
    }

    // 5. Extract from command descriptions
    if (plugin.contributes && plugin.contributes.commands) {
      plugin.contributes.commands.forEach(cmd => {
        if (cmd.description) {
          const cmdWords = this.parseDescription(cmd.description);
          cmdWords.forEach(word => keywords.add(word));
        }
        // Extract from command ID
        if (cmd.command) {
          const cmdParts = cmd.command.split(/[.\-_]/);
          cmdParts.forEach(part => {
            if (
              part.length >= this.keywordConfig.minKeywordLength &&
              !this.keywordConfig.stopWords.has(part.toLowerCase())
            ) {
              keywords.add(part.toLowerCase());
            }
          });
        }
      });
    }

    // 6. Extract from supportedDataTypes
    if (plugin.supportedDataTypes) {
      plugin.supportedDataTypes.forEach(dataType => {
        const typeParts = dataType.split(/[-_]/);
        typeParts.forEach(part => {
          if (
            part.length >= this.keywordConfig.minKeywordLength &&
            !this.keywordConfig.stopWords.has(part.toLowerCase())
          ) {
            keywords.add(part.toLowerCase());
          }
        });
      });
    }

    const result = Array.from(keywords);

    // Cache the result
    this.pluginKeywordsCache.set(pluginId, result);

    return result;
  }

  /**
   * Parse description text to extract meaningful keywords
   * @param {string} description - Description text
   * @returns {Array<string>} Extracted keywords
   */
  parseDescription(description) {
    const keywords = new Set();

    // Split by common delimiters and clean
    const words = description
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, ' ')
      .split(/\s+/);

    words.forEach(word => {
      // Remove common suffixes
      const cleaned = word.replace(/(ing|tion|ment|ness|ity)$/, '');

      if (cleaned.length >= this.keywordConfig.minKeywordLength && !this.keywordConfig.stopWords.has(cleaned)) {
        keywords.add(cleaned);
      }
    });

    return Array.from(keywords);
  }

  /**
   * Set the plugin manager instance
   * @param {PluginManagerV2} pluginManager - The plugin manager instance
   */
  setPluginManager(pluginManager) {
    this.pluginManager = pluginManager;
    this.invalidateCache();
    console.log('PluginToolsBridge: PluginManager connected');
  }

  /**
   * Invalidate the cached plugin tools
   */
  invalidateCache() {
    this.cachedPluginTools = null;
    this.cacheTimestamp = 0;
    // Also clear keyword cache when plugin tools change
    this.pluginKeywordsCache.clear();
    console.log('📦 PluginToolsBridge cache invalidated (tools + keywords)');
  }

  /**
   * Check if cache is valid
   * @returns {boolean}
   */
  isCacheValid() {
    return this.cachedPluginTools !== null && Date.now() - this.cacheTimestamp < this.cacheTimeout;
  }

  /**
   * Get all plugin tools in registry-compatible format
   * @returns {Array} Array of tool definitions
   */
  getAllPluginTools() {
    // Never cache callability: disable/uninstall and update must be reflected
    // on the next discovery, even when a legacy listener missed an event.
    const catalog = LegacyPluginCatalog.collectPluginToolCatalog(this.pluginManager);
    this.diagnostics = catalog.diagnostics;
    return catalog.tools;
  }

  convertPluginToTools(pluginId, _plugin, _type) {
    // The old entry point is metadata-only; never synthesize an alias or
    // executable contract from a plugin manifest.
    return this.getAllPluginTools().filter(tool => tool.plugin_id === pluginId);
  }

  /**
   * Get command metadata from plugin manifest
   * @param {Object} plugin - Plugin object
   * @param {string} commandId - Command ID
   * @returns {Object|null} Command metadata
   */
  getCommandMetadata(plugin, commandId) {
    if (!plugin.contributes || !plugin.contributes.commands) {
      return null;
    }

    return plugin.contributes.commands.find(cmd => cmd.command === commandId) || null;
  }

  /**
   * Get plugin tools relevant to a user query
   * @param {string} userQuery - User's query
   * @param {number} maxTools - Maximum number of tools to return
   * @returns {Array} Array of relevant plugin tools
   */
  getRelevantPluginTools(userQuery, maxTools = 10) {
    const allTools = this.getAllPluginTools();

    if (!userQuery || allTools.length === 0) {
      return allTools.slice(0, maxTools);
    }

    const queryLower = userQuery.toLowerCase();
    const scoredTools = [];

    for (const tool of allTools) {
      let score = 0;

      // Check tool name match
      if (
        queryLower.includes(tool.plugin_id.replace(/-/g, ' ')) ||
        queryLower.includes(tool.plugin_id.replace(/-/g, ''))
      ) {
        score += 50;
      }

      // Check description match
      if (tool.description) {
        const descWords = tool.description.toLowerCase().split(/\s+/);
        for (const word of descWords) {
          if (word.length > 3 && queryLower.includes(word)) {
            score += 10;
          }
        }
      }

      // Check plugin-specific keywords (dynamically extracted)
      const keywords = this.parseDescription(tool.description || '');
      for (const keyword of keywords) {
        if (queryLower.includes(keyword.toLowerCase())) score += 20;
      }

      // Check for visualization-related queries
      if (tool.plugin_type === 'visualization') {
        const vizKeywords = ['visualize', 'show', 'display', 'render', 'graph', 'plot', 'chart', 'draw'];
        for (const kw of vizKeywords) {
          if (queryLower.includes(kw)) {
            score += 15;
          }
        }
      }

      // Check for network-related queries
      if (tool.name.includes('network')) {
        const networkKeywords = ['network', 'interaction', 'connection', 'relationship', 'link'];
        for (const kw of networkKeywords) {
          if (queryLower.includes(kw)) {
            score += 20;
          }
        }
      }

      // Check supported data types
      if (tool.supported_data_types) {
        for (const dataType of tool.supported_data_types) {
          if (queryLower.includes(dataType.replace(/-/g, ' '))) {
            score += 25;
          }
        }
      }

      scoredTools.push({ tool, score });
    }

    // Sort by score and return top tools
    scoredTools.sort((a, b) => b.score - a.score);

    // Return tools with score > 0, or top tools if none match
    const relevantTools = scoredTools
      .filter(st => st.score > 0)
      .slice(0, maxTools)
      .map(st => st.tool);

    if (relevantTools.length === 0) {
      // Return some tools even if no direct match
      return scoredTools.slice(0, Math.min(3, maxTools)).map(st => st.tool);
    }

    return relevantTools;
  }

  /**
   * Generate system prompt section for plugin tools
   * @param {string} userQuery - User's query for relevance filtering
   * @returns {string} System prompt section
   */
  generatePluginToolsPromptSection(userQuery = '') {
    const tools = userQuery ? this.getRelevantPluginTools(userQuery, 15) : this.getAllPluginTools();

    if (tools.length === 0) {
      return '';
    }

    let prompt = '\n\n=== PLUGIN SYSTEM TOOLS ===\n';
    prompt += 'The following plugin tools are available through the Plugin System:\n\n';

    // Group by plugin
    const pluginGroups = new Map();
    for (const tool of tools) {
      const pluginId = tool.plugin_id;
      if (!pluginGroups.has(pluginId)) {
        pluginGroups.set(pluginId, {
          name: tool.plugin_name,
          type: tool.plugin_type,
          tools: [],
        });
      }
      pluginGroups.get(pluginId).tools.push(tool);
    }

    // Generate prompt for each plugin
    for (const [, group] of pluginGroups) {
      prompt += `**${group.name}** (${group.type}):\n`;

      for (const tool of group.tools) {
        prompt += `  - ${tool.name}: ${tool.description}\n`;

        // Add parameter hints for visualization tools
        if (tool.plugin_type === 'visualization' && tool.parameters?.properties?.data) {
          prompt += `    Usage: {"tool_name": "${tool.name}", "parameters": {"data": {"nodes": [...], "edges": [...]}}}\n`;
        }
      }
      prompt += '\n';
    }

    prompt +=
      '\nNOTE: Only the currently listed plugin tools are callable. Use their registered parameter contracts.\n';

    return prompt;
  }

  /**
   * Generate example parameters for a tool
   * @param {Object} tool - Tool definition
   * @returns {Object} Example parameters
   */
  generateExampleParameters(tool) {
    if (!tool.parameters || !tool.parameters.properties) {
      return {};
    }

    const example = {};
    const props = tool.parameters.properties;
    const required = tool.parameters.required || [];

    for (const [key, schema] of Object.entries(props)) {
      if (required.includes(key) || Object.keys(example).length < 2) {
        switch (schema.type) {
          case 'string':
            example[key] = schema.example || 'example_value';
            break;
          case 'number':
            example[key] = schema.example || 0.7;
            break;
          case 'array':
            example[key] = schema.example || [];
            break;
          case 'object':
            example[key] = schema.example || {};
            break;
          case 'boolean':
            example[key] = schema.example !== undefined ? schema.example : true;
            break;
          default:
            example[key] = null;
        }
      }
    }

    return example;
  }

  /**
   * Get plugin tool by name
   * @param {string} toolName - Full tool name (plugin-id.function-name)
   * @returns {Object|null} Tool definition or null if not found
   */
  getPluginTool(toolName) {
    const allTools = this.getAllPluginTools();
    return allTools.find(t => t.name === toolName) || null;
  }

  /**
   * Check if a tool name is a plugin tool
   * @param {string} toolName - Tool name to check
   * @returns {boolean}
   */
  isPluginTool(toolName) {
    if (!toolName || !toolName.includes('.')) {
      return false;
    }

    const tool = this.getPluginTool(toolName);
    return tool !== null;
  }

  /**
   * Get statistics about available plugin tools
   * @returns {Object} Statistics object
   */
  getStatistics() {
    const allTools = this.getAllPluginTools();

    const stats = {
      totalPluginTools: allTools.length,
      byType: {},
      byPlugin: {},
      timestamp: Date.now(),
    };

    for (const tool of allTools) {
      // Count by type
      const type = tool.plugin_type;
      stats.byType[type] = (stats.byType[type] || 0) + 1;

      // Count by plugin
      const pluginId = tool.plugin_id;
      stats.byPlugin[pluginId] = (stats.byPlugin[pluginId] || 0) + 1;
    }

    return stats;
  }
}

// Export for Node.js
if (typeof module !== 'undefined' && module.exports) {
  module.exports = PluginToolsBridge;
}

// Export for browser
if (typeof window !== 'undefined') {
  window.PluginToolsBridge = PluginToolsBridge;
}

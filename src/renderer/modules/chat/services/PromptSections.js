class PromptSections {
  static estimatePromptTokens(text) {
    if (!text) return 0;
    return Math.ceil(String(text).length / 4);
  }

  /**
   * Get system prompt section configuration from ChatBox settings
   * @returns {object} Section config with toggles and order
   */
  static getSystemPromptSectionConfig(chat) {
    const defaultOrder = [
      'systemInstructions',
      'currentContext',
      'dynamicTools',
      'toolExamples',
      'toolGuidelines',
      'responseFormat',
      'toolCategories',
      'memoryContext',
    ];

    const order = chat.configManager.get('chatboxSettings.systemPromptSectionOrder', defaultOrder);
    const toggles = {};
    for (const key of defaultOrder) {
      const settingKey = `chatboxSettings.systemPromptInclude${key.charAt(0).toUpperCase() + key.slice(1)}`;
      toggles[key] = chat.configManager.get(settingKey, true);
    }

    return { order, toggles };
  }

  /**
   * Apply section configuration to a dynamically generated system prompt.
   * Filters out disabled sections and reorders them based on user configuration.
   * @param {string} prompt - The original system prompt
   * @param {object} sectionConfig - Section configuration with toggles and order
   * @param {string} userQuery - Current user query for memory context
   * @returns {Promise<string>} - Filtered and reordered system prompt
   */
  static async applySystemPromptSectionConfig(chat, prompt, sectionConfig, userQuery) {
    const { order, toggles } = sectionConfig;

    // Parse the dynamic prompt into sections by markdown headers
    const sections = chat.parseSystemPromptSections(prompt);

    // Filter and reorder sections based on configuration
    const orderedSections = [];
    for (const sectionKey of order) {
      if (!toggles[sectionKey]) continue; // Skip disabled sections

      const sectionContent = chat.mapSectionKeyToContent(sectionKey, sections);
      if (sectionContent) {
        orderedSections.push(sectionContent);
      }
    }

    // Add any sections from the original prompt that weren't mapped
    for (const [header] of Object.entries(sections)) {
      const isMapped = chat.mapHeaderToSectionKey(header);
      if (!isMapped || !toggles[isMapped]) continue;
      // Already included above
    }

    // Add memory context if enabled
    if (toggles.memoryContext) {
      const memoryContext = await chat.getMemoryContext(userQuery);
      if (memoryContext) {
        orderedSections.push(`## Memory Context\n\n${memoryContext}`);
      }
    }

    return orderedSections.join('\n\n');
  }

  /**
   * Parse a system prompt into sections by markdown headers
   * @param {string} prompt - The system prompt to parse
   * @returns {object} Map of header -> content
   */
  static parseSystemPromptSections(prompt) {
    const sections = {};
    const lines = prompt.split('\n');
    let currentHeader = null;
    let currentContent = [];

    for (const line of lines) {
      if (line.startsWith('## ')) {
        // Save previous section
        if (currentHeader !== null) {
          sections[currentHeader] = currentContent.join('\n').trim();
        } else if (currentContent.length > 0) {
          // Content before any ## header is the preamble (system instructions / role definition)
          sections['_preamble'] = currentContent.join('\n').trim();
        }
        currentHeader = line.replace(/^##\s+/, '').trim();
        currentContent = [line];
      } else if (currentHeader !== null) {
        currentContent.push(line);
      } else {
        // Content before any header - treat as preamble
        currentContent.push(line);
      }
    }

    // Save last section
    if (currentHeader !== null) {
      sections[currentHeader] = currentContent.join('\n').trim();
    } else if (currentContent.length > 0) {
      // No headers found, treat entire prompt as one section
      sections['_preamble'] = currentContent.join('\n').trim();
    }

    return sections;
  }

  /**
   * Map a section key (from config) to content from parsed sections
   * @param {string} sectionKey - Section key from configuration
   * @param {object} sections - Parsed sections map
   * @returns {string|null} - Content for this section
   */
  static mapSectionKeyToContent(sectionKey, sections) {
    const headerMappings = {
      systemInstructions: ['CodeXomics', 'Enhanced Dynamic Tools System', 'Comprehensive Tools System'],
      currentContext: ['Current Context', '🧬 Current Context'],
      dynamicTools: [
        'Directly Available Tools',
        '🔧 Directly Available Tools',
        '🔧 Directly Available Tools (Built-in)',
        'Built-in Tools',
        'MCP Server Tools',
        'Extended Tools',
        'Plugin Tools',
      ],
      toolExamples: ['Tool Usage Examples', '📚 Tool Usage Examples'],
      toolGuidelines: ['Tool Selection Guidelines', '🎯 Enhanced Tool Selection Guidelines', 'Tool Usage Guidelines'],
      responseFormat: ['Response Format', '⚡ Response Format'],
      toolCategories: [
        'Tool Categories',
        '🔄 Tool Categories',
        'Tool Categories & Relationships',
        '🔄 Tool Categories & Relationships',
      ],
    };

    // For systemInstructions, combine _preamble (role definition) with any matched header content
    if (sectionKey === 'systemInstructions') {
      const parts = [];
      if (sections['_preamble']) {
        parts.push(sections['_preamble']);
      }
      const possibleHeaders = headerMappings[sectionKey] || [];
      for (const header of possibleHeaders) {
        if (sections[header]) {
          parts.push(sections[header]);
        }
      }
      return parts.length > 0 ? parts.join('\n\n') : null;
    }

    const possibleHeaders = headerMappings[sectionKey] || [];

    // For dynamicTools, combine Built-in + Extended tools sections + Plugin tools
    if (sectionKey === 'dynamicTools') {
      const toolParts = [];
      // Collect all built-in tool sections
      for (const header of possibleHeaders) {
        if (sections[header]) {
          toolParts.push(sections[header]);
        }
      }
      if (toolParts.length > 0) {
        return toolParts.join('\n\n');
      }
    }

    for (const header of possibleHeaders) {
      if (sections[header]) {
        return sections[header];
      }
    }

    return null;
  }

  /**
   * Map a header text back to a section key
   * @param {string} header - Header text
   * @returns {string|null} - Section key or null
   */
  static mapHeaderToSectionKey(header) {
    const normalizedHeader = header
      .toLowerCase()
      .replace(/[^\w\s]/g, '')
      .trim();
    if (normalizedHeader.includes('context')) return 'currentContext';
    if (
      normalizedHeader.includes('built-in') ||
      normalizedHeader.includes('directly available') ||
      normalizedHeader.includes('extended tools') ||
      normalizedHeader.includes('plugin tools') ||
      normalizedHeader.includes('mcp server tools')
    ) {
      return 'dynamicTools';
    }
    if (normalizedHeader.includes('example')) return 'toolExamples';
    if (normalizedHeader.includes('guideline') || normalizedHeader.includes('selection')) return 'toolGuidelines';
    if (normalizedHeader.includes('response format')) return 'responseFormat';
    if (normalizedHeader.includes('categor') || normalizedHeader.includes('relationship')) return 'toolCategories';
    if (normalizedHeader.includes('memory')) return 'memoryContext';
    return 'systemInstructions'; // Default to system instructions
  }

  /**
   * Retrieve memory context for the current user query
   * @param {string} userQuery - Current user query for context matching
   * @returns {Promise<string|null>} - Formatted memory context or null if no relevant memories
   */
  static async getMemoryContext(chat, userQuery) {
    try {
      // Check if memory system is available and enabled
      if (!chat.memorySystem || !chat.configManager.get('chatboxSettings.memorySystemEnabled', false)) {
        return null;
      }

      // Check if ChatBox memory system is enabled (separate from Multi-Agent)
      const memorySystemEnabled = chat.configManager.get('chatboxSettings.memorySystemEnabled', false);
      if (!memorySystemEnabled) {
        return null;
      }

      console.log('🧠 [getMemoryContext] Retrieving memory context for query:', userQuery);

      // Infer task type and prepare context for memory search
      const taskType = chat.inferTaskType(userQuery);
      const context = {
        userQuery: userQuery,
        currentTime: new Date().toISOString(),
        sessionId: chat.getSessionId(),
        taskType: taskType,
      };

      // Call memory system to search for relevant context
      // For general chat context, we use "chat_context" as function name
      const memoryContext = await chat.memorySystem.retrieveMemoryContext('chat_context', context, context);

      if (!memoryContext || !memoryContext.results || memoryContext.results.length === 0) {
        console.log('🧠 [getMemoryContext] No relevant memories found for query');
        return null;
      }

      // Format memory context for LLM
      const formattedContext = chat.formatMemoryContextForLLM(memoryContext);
      console.log('🧠 [getMemoryContext] Retrieved memory context:', formattedContext);

      return formattedContext;
    } catch (error) {
      console.warn('🧠 [getMemoryContext] Failed to retrieve memory context:', error);
      return null; // Don't fail the entire system message building process
    }
  }

  /**
   * Format memory context for LLM consumption
   * @param {object} memoryContext - Raw memory context from MemorySystem
   * @returns {string} - Formatted memory context
   */
  static formatMemoryContextForLLM(memoryContext) {
    if (!memoryContext || !memoryContext.results || memoryContext.results.length === 0) {
      return '';
    }

    let formatted = '';
    const results = memoryContext.results.slice(0, 5); // Limit to top 5 most relevant

    for (const result of results) {
      // Format each memory entry
      let memoryText = `• ${result.concept || 'Relevant previous action'}`;

      // Add relevance score if available
      if (result.score !== undefined) {
        memoryText += ` (relevance: ${(result.score * 100).toFixed(1)}%)`;
      }

      // Add properties if available
      if (result.properties) {
        if (result.properties.usage_count) {
          memoryText += ` - used ${result.properties.usage_count} times`;
        }

        if (result.properties.success_rate !== undefined) {
          memoryText += ` (${Math.round(result.properties.success_rate * 100)}% success rate)`;
        }

        if (result.properties.type) {
          memoryText += ` - type: ${result.properties.type}`;
        }

        if (result.properties.category) {
          memoryText += ` - category: ${result.properties.category}`;
        }
      }

      formatted += memoryText + '\n';
    }

    if (formatted) {
      return `Based on previous similar queries, here are relevant patterns:\n${formatted.trim()}`;
    }

    return '';
  }

  /**
   * Infer task type from user query for better memory retrieval
   * @param {string} userQuery - User query to analyze
   * @returns {string} - Inferred task type
   */
  static inferTaskType(userQuery) {
    if (!userQuery) return 'general';

    const query = userQuery.toLowerCase();

    // Gene analysis patterns
    if (query.includes('gene') || query.includes('sequence') || query.includes('protein')) {
      return 'gene_analysis';
    }

    // Search patterns
    if (query.includes('search') || query.includes('find') || query.includes('lookup')) {
      return 'search';
    }

    // Analysis patterns
    if (query.includes('analyze') || query.includes('analysis') || query.includes('compare')) {
      return 'analysis';
    }

    // Navigation patterns
    if (query.includes('navigate') || query.includes('zoom') || query.includes('goto')) {
      return 'navigation';
    }

    // Data retrieval patterns
    if (query.includes('download') || query.includes('get') || query.includes('fetch')) {
      return 'data_retrieval';
    }

    return 'general';
  }

  /**
   * Get current session ID for memory correlation
   * @returns {string} - Session identifier
   */
  static getSessionId(chat) {
    return chat.sessionId || `session_${Date.now()}`;
  }

  /**
   * Process variables in user-defined system prompts
   * Supports variables like {genome_info}, {current_state}, etc.
   */
  static processSystemPromptVariables(chat, systemPrompt) {
    const context = chat.getCurrentContext();

    // Create detailed current state
    const detailedCurrentState = chat.getDetailedCurrentState(context);

    // Create comprehensive tools list
    const allToolsDetailed = chat.getAllToolsDetailed(context);

    // Define available variables
    const variables = {
      genome_info: chat.getGenomeInfoSummary(),
      current_state: detailedCurrentState,
      loaded_files: chat.getLoadedFilesSummary(),
      visible_tracks: chat.getVisibleTracksSummary(),
      current_chromosome: context.genomeBrowser.currentState.currentChromosome || 'None',
      current_position: chat.getCurrentPositionSummary(context),
      annotations_count: context.genomeBrowser.currentState.annotationsCount || 0,
      sequence_length: context.genomeBrowser.currentState.sequenceLength || 0,
      user_features_count: context.genomeBrowser.currentState.userDefinedFeaturesCount || 0,
      available_tools: context.genomeBrowser.availableTools.join(', '),
      all_tools: allToolsDetailed,
      total_tools: context.genomeBrowser.toolSources.total,
      local_tools: context.genomeBrowser.toolSources.local,
      plugin_tools: context.genomeBrowser.toolSources.plugins,
      mcp_tools: context.genomeBrowser.toolSources.mcp,
      all_available_tools: context.genomeBrowser.availableTools.map(tool => `- ${tool}`).join('\n'),
      mcp_servers: chat.getMCPServersSummary(),
      plugin_functions: chat.getPluginFunctionsSummary(),
      microbe_functions: chat.getMicrobeGenomicsFunctionsDetailed(),
      timestamp: new Date().toISOString(),
      date: new Date().toLocaleDateString(),
      time: new Date().toLocaleTimeString(),
    };

    // Replace variables in the format {variable_name}
    let processedPrompt = systemPrompt;
    for (const [varName, varValue] of Object.entries(variables)) {
      const regex = new RegExp(`\\{${varName}\\}`, 'gi');
      processedPrompt = processedPrompt.replace(regex, varValue);
    }

    return processedPrompt;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = PromptSections;
} else {
  window.PromptSections = PromptSections;
}

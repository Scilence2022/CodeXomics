class ToolCatalogView {
  static async listAvailableTools(chat, parameters = {}, selectedTools = null) {
    const {
      category = null,
      include_details = false,
      format = 'summary',
      userQuery = null,
      query = null,
      tool_name: exactName = null,
      context = null,
    } = parameters;

    console.log('📋 [ChatManager] Listing available tools', { category, include_details, format, userQuery });

    try {
      const result = {
        success: true,
        tool: 'list_available_tools',
        timestamp: new Date().toISOString(),
        total_tools: 0,
        total_registered: 0,
        categories: {},
        tools: [],
        filtered_category: category,
        query_filtered: false,
      };

      let registryLoaded = false;
      // Get tools from dynamic tools registry if available
      if (chat.dynamicToolsEnabled && chat.dynamicTools) {
        try {
          const fullRegistry = await chat.dynamicTools.getAllTools();
          result.total_registered = Array.isArray(fullRegistry) ? fullRegistry.length : 0;

          // When a user query is supplied and the registry can score relevance, narrow
          // the listing to the same subset that will actually be offered to the LLM for
          // this request — otherwise the inventory misleadingly shows every registered
          // tool no matter what the user asked for.
          let toolsToList = fullRegistry;
          if (exactName) {
            toolsToList = fullRegistry.filter(tool => tool.name === exactName);
            result.filtered_tool = exactName;
            result.query_filtered = true;
          } else if (query) {
            toolsToList = await chat.dynamicTools.searchTools(query, chat.getDynamicToolsSelectionLimit(), category);
            result.query_filtered = true;
          } else if (selectedTools) {
            const definitions = new Map(fullRegistry.map(tool => [tool.name, tool]));
            toolsToList = selectedTools.map(tool => definitions.get(tool.name)).filter(Boolean);
            result.query_filtered = true;
          } else if (userQuery && typeof chat.dynamicTools.selectRelevantTools === 'function') {
            toolsToList = chat.dynamicTools.selectRelevantTools(
              userQuery,
              context || {},
              chat.getDynamicToolsSelectionLimit()
            );
            result.query_filtered = true;
          }

          // An exact lookup also advertises the tool for the next round. Match prompt eligibility.
          const availability = chat.getToolAvailabilityContext?.();
          for (const tool of toolsToList) {
            if (availability && chat.dynamicTools.isToolAvailable?.(tool.name, availability) === false) {
              if (exactName && !result.unavailable_reason) {
                result.unavailable_reason =
                  chat.dynamicTools.getToolUnavailabilityReason?.(tool.name, availability) ||
                  `Tool "${tool.name}" is registered, but is not available in the current context.`;
              }
              continue;
            }
            const cat = tool.category || 'uncategorized';

            // Skip if category filter is set and doesn't match
            if (category && cat !== category) continue;

            if (!result.categories[cat]) {
              result.categories[cat] = {
                name: cat,
                count: 0,
                tools: [],
              };
            }

            const toolInfo = {
              name: tool.name,
              description: tool.description || 'No description available',
            };

            if (exactName || include_details || format === 'detailed') {
              toolInfo.keywords = tool.keywords || [];
              toolInfo.parameters = chat.dynamicTools.sanitizeNativeSchema
                ? chat.dynamicTools.sanitizeNativeSchema(chat.dynamicTools.normalizeToolSchema(tool), true)
                : tool.parameters || {};
            }

            result.categories[cat].tools.push(toolInfo);
            result.categories[cat].count++;
            result.tools.push(toolInfo);
            result.total_tools++;
          }

          registryLoaded = true;
          console.log(`✅ [ChatManager] Listed ${result.total_tools} tools from dynamic registry`);
        } catch (error) {
          console.warn('⚠️ [ChatManager] Error getting dynamic tools, using fallback:', error);
        }
      }

      // Fallback or supplement with core tools from getCoreToolsByCategory
      if (!registryLoaded) {
        if (exactName || query) throw new Error('Tool registry unavailable for a filtered lookup');
        const coreTools = chat.getCoreToolsInfo(category, include_details);
        result.categories = coreTools.categories;
        result.tools = coreTools.tools;
        result.total_tools = coreTools.total;
        console.log(`✅ [ChatManager] Listed ${result.total_tools} tools from core tools`);
      }

      // Format message based on format type
      if (format === 'summary') {
        result.message = chat.formatToolsSummary(result);
      } else {
        result.message = chat.formatToolsDetailed(result);
      }

      return result;
    } catch (error) {
      console.error('❌ [ChatManager] Error listing available tools:', error);
      return {
        success: false,
        error: error.message,
        tool: 'list_available_tools',
        timestamp: new Date().toISOString(),
      };
    }
  }

  /**
   * Get core tools information
   */
  static getCoreToolsInfo(category = null, includeDetails = false) {
    const coreCategories = {
      navigation: {
        name: 'Navigation & State Management',
        tools: [
          'navigate_to_position',
          'jump_to_gene',
          'find_gene_by_name',
          'list_genome_tabs',
          'switch_genome_tab',
          'run_on_tabs',
          'compare_genomes',
          'list_analysis_runs',
          'get_analysis_run',
          'list_views',
          'open_new_view',
          'close_genome_tab',
          'detach_genome_tab',
          'reorder_genome_tabs',
          'open_plasmid_analysis',
          'export_plasmid_map',
          'set_display_mode',
          'create_genome_tab',
          'switch_to_view',
          'close_view',
          'zoom_in',
          'zoom_out',
          'get_current_state',
          'save_view_state',
          'restore_view_state',
        ],
      },
      sequence: {
        name: 'Sequence Analysis',
        tools: [
          'get_sequence',
          'translate_dna',
          'reverse_complement',
          'compute_gc',
          'calc_region_gc',
          'get_coding_sequence',
        ],
      },
      database: {
        name: 'Database Integration',
        tools: ['search_uniprot_database', 'get_uniprot_entry', 'analyze_interpro_domains', 'search_interpro_entry'],
      },
      protein: {
        name: 'Protein Structure',
        tools: ['search_pdb_structures', 'fetch_protein_structure', 'search_alphafold_structures'],
      },
      file_loading: {
        name: 'File Loading',
        tools: ['load_genome_file', 'load_annotation_file', 'load_variant_file', 'load_reads_file'],
      },
      system: {
        name: 'System Management',
        tools: ['get_working_directory', 'set_working_directory', 'list_available_tools'],
      },
      sequence_editing: {
        name: 'Sequence Editing',
        tools: ['copy_sequence', 'paste_sequence', 'insert_sequence', 'delete_sequence', 'execute_actions'],
      },
    };

    const result = { categories: {}, tools: [], total: 0 };

    for (const [catKey, catInfo] of Object.entries(coreCategories)) {
      if (category && catKey !== category) continue;

      result.categories[catKey] = {
        name: catInfo.name,
        count: catInfo.tools.length,
        tools: catInfo.tools.map(name => ({
          name,
          description: `${catInfo.name} tool`,
        })),
      };

      result.tools.push(...result.categories[catKey].tools);
      result.total += catInfo.tools.length;
    }

    return result;
  }

  /**
   * Format tools list as summary
   */
  static formatToolsSummary(result) {
    let message = `📋 **Available Tools Summary**\n\n`;
    if (result.query_filtered && result.total_registered > result.total_tools) {
      message +=
        `**Tools selected for this request:** ${result.total_tools} ` +
        `(of ${result.total_registered} registered)\n\n`;
    } else {
      message += `**Total Tools:** ${result.total_tools}\n\n`;
    }

    if (result.total_tools === 0 && result.unavailable_reason) {
      message += `${result.unavailable_reason}\n`;
    }

    for (const [catKey, catInfo] of Object.entries(result.categories)) {
      message += `### ${catInfo.name || catKey} (${catInfo.count} tools)\n`;
      message += catInfo.tools.map(t => `- ${t.name}`).join('\n');
      message += '\n\n';
    }

    return message;
  }

  /**
   * Format tools list with details
   */
  static formatToolsDetailed(result) {
    let message = `📋 **Available Tools (Detailed)**\n\n`;
    message += `**Total Tools:** ${result.total_tools}\n\n`;

    if (result.total_tools === 0 && result.unavailable_reason) {
      message += `${result.unavailable_reason}\n`;
    }

    for (const [catKey, catInfo] of Object.entries(result.categories)) {
      message += `### ${catInfo.name || catKey}\n`;
      for (const tool of catInfo.tools) {
        message += `- **${tool.name}**: ${tool.description}\n`;
      }
      message += '\n';
    }

    return message;
  }

  /**
   * Render the Dynamic Tool registration system's available-tools listing into the
   * thinking-process panel, before the first LLM round of a request. This gives the
   * user visibility into exactly which dynamically-registered tools the agent can use
   * for the current query.
   *
   * The listing is wrapped in a collapsed <details> so it never dominates the panel;
   * the user can expand it to inspect the full categorized registry. Failures are
   * swallowed — surfacing the tool inventory must never block request processing.
   */
  static async displayAvailableToolsInThinking(chat, chatToolStatus) {
    console.log('🧰 [ChatManager] displayAvailableToolsInThinking invoked', {
      showThinkingProcess: chat.showThinkingProcess,
      showAvailableTools: chat.showAvailableTools,
      dynamicToolsEnabled: chat.dynamicToolsEnabled,
    });

    // Controlled by its own ChatBox setting ("Show available tools"). It renders into
    // the thinking-process panel, so the thinking process must also be visible.
    if (chat.showAvailableTools === false) return;
    if (!chat.showThinkingProcess) return;

    try {
      // Pass the current user query/context through so the listing reflects the same
      // query-relevant subset that buildSystemMessage()/generateDynamicSystemPrompt()
      // actually hands to the LLM, rather than the full static registry — otherwise
      // this panel always reports the same total no matter what the user asked.
      const userQuery = chat.getLastUserQuery();
      let context = null;
      if (typeof chat.getCurrentContextForDynamicTools === 'function') {
        context = chat.getCurrentContextForDynamicTools();
      } else if (chat.getCurrentContext) {
        context = chat.getCurrentContext();
      }
      const selection = chat.lastSystemPromptMetadata;
      const selected =
        selection?.mode === 'dynamic' && selection.userQuery === userQuery ? selection.selectedTools : null;
      const toolsResult = await chat.listAvailableTools({ format: 'summary', userQuery, context }, selected);

      const t = chatToolStatus;
      const escape = value => chat.escapeHtml(value);

      // Even when enumeration fails, surface a brief note so the panel never goes
      // silently missing — the user explicitly wants tool visibility before round 1.
      if (!toolsResult || toolsResult.success === false) {
        console.warn('🧰 [ChatManager] listAvailableTools returned no usable result', toolsResult);
        chat.updateThinkingMessage(
          `<br><span style="color: #888;">🧰 ${escape(t('toolRegistryUnavailable', 'Tool registry unavailable for this request.'))}</span>`
        );
        return;
      }

      const total = toolsResult.total_tools ?? (Array.isArray(toolsResult.tools) ? toolsResult.tools.length : 0);
      console.log(`🧰 [ChatManager] Rendering ${total} available tool(s) into thinking process`);

      const sourceLabel =
        chat.dynamicToolsEnabled && chat.dynamicTools
          ? t('dynamicToolRegistry', 'Dynamic Tool registry')
          : t('coreToolRegistry', 'core registry');
      const countLabel =
        toolsResult.query_filtered && toolsResult.total_registered > total
          ? t('selectedToolCount', '{{count}} selected for this request, of {{registered}} registered', {
              count: total,
              registered: toolsResult.total_registered,
            })
          : `${total}`;

      if (!total) {
        chat.updateThinkingMessage(
          `<br><span style="color: #888;">🧰 ${escape(t('noRegisteredTools', 'No tools registered in the {{registry}}.', { registry: sourceLabel }))}</span>`
        );
        return;
      }

      const contextService = chat.services && chat.services.context;
      let inner = '';
      if (contextService && typeof contextService.renderAvailableToolsVisualization === 'function') {
        inner = contextService.renderAvailableToolsVisualization(toolsResult, {
          title: t('selectedToolsTitle', 'Selected Tools'),
          categoriesOpen: false,
        });
      } else {
        inner = `<div style="color: #555;">${escape(t('selectedToolsTitle', 'Selected Tools'))} (${total})</div>`;
      }

      const block =
        `<br><details style="margin: 6px 0;">` +
        `<summary style="cursor: pointer; color: #1565C0; font-weight: 600;">` +
        `🧰 ${escape(t('availableToolsDetails', 'Available tools from {{registry}} ({{counts}}) — click to expand', { registry: sourceLabel, counts: countLabel }))}</summary>` +
        `${inner}</details>`;

      chat.updateThinkingMessage(block);
    } catch (error) {
      console.warn('[ChatManager] Failed to display available tools in thinking process:', error);
      chat.updateThinkingMessage(
        `<br><span style="color: #888;">🧰 Tool registry unavailable (${chat.escapeHtml ? chat.escapeHtml(error.message || 'error') : 'error'}).</span>`
      );
    }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ToolCatalogView;
} else {
  window.ToolCatalogView = ToolCatalogView;
}

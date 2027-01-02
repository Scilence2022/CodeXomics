class ToolCatalogView {
  static async listAvailableTools(chat, parameters = {}, selectedTools = null) {
    const {
      category = null,
      include_details = false,
      format = 'summary',
      userQuery = null,
      query = null,
      tool_name: exactName = null,
      // Context supplied in a tool argument is not an authorization source.
      context: _untrustedContext = null,
    } = parameters;

    console.log('📋 [ChatManager] Listing available tools', { category, include_details, format, userQuery });

    try {
      const result = {
        success: true,
        tool: 'list_available_tools',
        timestamp: new Date().toISOString(),
        total_tools: 0,
        total_registered: null,
        total_eligible: null,
        total_selected: null,
        blocked_matches: [],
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

          // Rank and diagnose using current trusted context, never the
          // caller-supplied context field. Eligibility does not grant approval.
          const availability = chat.getToolAvailabilityContext?.();
          const trustedContext = { ...chat.getCurrentContextForDynamicTools?.(), ...availability };
          const blockedReasons = new Map();
          const registry = new Map(fullRegistry.map(tool => [tool.name, tool]));
          if (availability && typeof chat.dynamicTools.isToolAvailable === 'function') {
            for (const tool of fullRegistry) {
              if (chat.dynamicTools.isToolAvailable(tool.name, availability) === false) {
                blockedReasons.set(tool.name,
                  chat.dynamicTools.getToolUnavailabilityReason?.(tool.name, availability) ||
                  'Tool is not available in the current context.');
              }
            }
            result.total_eligible = fullRegistry.length - blockedReasons.size;
            result.scope_status = availability.scopeStatus || (availability.applicationTools ? 'document_only' : 'local_or_workspace');
            if (availability.genomeContextStatus) result.genome_context_status = availability.genomeContextStatus;
            if (availability.genomeContextTargetWindowId) {
              result.genome_context_window_id = availability.genomeContextTargetWindowId;
            }
          }

          // A selection is the metadata of an actual model prompt, not the
          // count of search results. Do not infer one from a fresh query.
          const advertised = selectedTools ??
            (chat.conversationState?.isProcessing ? chat.lastSystemPromptMetadata?.selectedTools : null);
          if (Array.isArray(advertised)) {
            const names = new Set(advertised.map(tool => tool.name).filter(Boolean));
            result.total_selected = names.size;
            result.total_selected_eligible = result.total_eligible == null ? null :
              [...names].filter(name => registry.has(name) && !blockedReasons.has(name)).length;
          }

          let toolsToList = fullRegistry;
          let limit = null;
          if (exactName) {
            toolsToList = fullRegistry.filter(tool => tool.name === exactName);
            result.filtered_tool = exactName;
            result.query_filtered = true;
          } else if (query) {
            // Preserve blocked matching names for diagnostics, and filter
            // before truncating eligible results to the listing budget.
            const configuredLimit = chat.getDynamicToolsSelectionLimit();
            limit = Number.isInteger(configuredLimit) && configuredLimit > 0 ? configuredLimit : 10;
            toolsToList = await chat.dynamicTools.searchTools(query, fullRegistry.length, category, trustedContext);
            result.query_filtered = true;
          } else if (selectedTools) {
            toolsToList = selectedTools.map(tool => registry.get(tool.name)).filter(Boolean);
            result.query_filtered = true;
          } else if (userQuery && typeof chat.dynamicTools.selectRelevantTools === 'function') {
            toolsToList = chat.dynamicTools.selectRelevantTools(
              userQuery, trustedContext, chat.getDynamicToolsSelectionLimit(), undefined,
              { eligible: name => !blockedReasons.has(name) }
            );
            result.query_filtered = true;
          }

          const candidates = [...new Set(toolsToList.map(tool => tool.name))]
            .map(name => registry.get(name)).filter(tool => tool && (!category || tool.category === category));
          if (exactName || query || selectedTools) {
            // Name and reason only. These are not callable results; never
            // include schemas or pass them to a later advertisement step.
            const blocked = candidates.filter(tool => blockedReasons.has(tool.name));
            result.blocked_match_count = blocked.length;
            result.blocked_matches = blocked.slice(0, 20)
              .map(tool => ({ name: tool.name, reason: blockedReasons.get(tool.name) }));
            if (result.blocked_matches.length) {
              result.unavailable_reason = exactName
                ? result.blocked_matches[0].reason
                : 'Some matching tools are registered but unavailable in the current scope or configuration.';
            }
          }
          const eligibleMatches = candidates.filter(tool => !blockedReasons.has(tool.name));
          // A successful directory lookup is not proof that the requested
          // operation exists, is eligible, or has been approved. Keep a
          // machine-readable outcome even when the returned list is empty.
          if (exactName || query) {
            result.lookup_status =
              result.total_eligible == null
                ? 'eligibility_unverified'
                : eligibleMatches.length
                  ? 'eligible_matches'
                  : result.blocked_match_count
                    ? 'blocked_matches'
                    : 'no_match';
            if (result.lookup_status === 'blocked_matches') {
              result.lookup_note =
                'Matching names are registered but not callable in this context. Report the reason; do not repeat the lookup or suggest a workaround unless the user has explicitly changed the scope or configuration.';
            } else if (result.lookup_status === 'no_match') {
              result.lookup_note =
                'No matching registered tool in this lookup. Do not claim that the requested feature is callable.';
            } else if (result.lookup_status === 'eligibility_unverified') {
              result.lookup_note =
                'Tool eligibility was not verified. Do not infer execution access from this directory result.';
            } else {
              result.lookup_note =
                'Returned matches passed scope/configuration filtering; this is not execution approval or evidence of a successful operation.';
            }
          }
          for (const tool of limit === null ? eligibleMatches : eligibleMatches.slice(0, limit)) {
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
        // Core fallback is not evidence that the full registry or eligibility
        // was verified. Preserve document-only restrictions.
        const availability = chat.getToolAvailabilityContext?.();
        const coreTools = chat.getCoreToolsInfo(category, include_details);
        for (const [key, info] of Object.entries(coreTools.categories)) {
          const tools = info.tools.filter(tool => !availability?.applicationTools || availability.applicationTools.includes(tool.name));
          if (!tools.length) continue;
          result.categories[key] = { ...info, tools, count: tools.length };
          result.tools.push(...tools);
        }
        result.total_tools = result.tools.length;
        result.scope_status = availability?.scopeStatus;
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
  static formatCatalogDiagnostics(result) {
    if (result.total_registered == null) return `**Returned tools:** ${result.total_tools} (registry/selection not verified)\n\n`;
    let message = `**Registered:** ${result.total_registered} · **Scope/config eligible:** ${result.total_eligible ?? 'Unknown'} · **Selected in prompt:** ${result.total_selected ?? 'Not verified'}\n`;
    const matchLabel = result.total_eligible == null ? 'Returned catalog matches' : 'Returned eligible matches';
    message += `**${matchLabel}:** ${result.total_tools} (eligibility is not execution approval).\n\n`;
    if (result.scope_status) message += `Scope: ${result.scope_status}\n`;
    if (result.genome_context_status) {
      const scope = result.genome_context_window_id ? ` (windowId ${result.genome_context_window_id} only)` : '';
      message += `Data context: ${result.genome_context_status}${scope}\n`;
    }
    for (const item of result.blocked_matches || []) message += `- Not callable: ${item.name} — ${item.reason}\n`;
    if (result.unavailable_reason && !result.blocked_matches?.length) message += `${result.unavailable_reason}\n`;
    if (result.lookup_note) message += `${result.lookup_note}\n`;
    return message + '\n';
  }

  static formatToolsSummary(result) {
    let message = `📋 **Available Tools Summary**\n\n` + this.formatCatalogDiagnostics(result);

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
    let message = `📋 **Available Tools (Detailed)**\n\n` + this.formatCatalogDiagnostics(result);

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
      const sourceLabel =
        chat.dynamicToolsEnabled && chat.dynamicTools
          ? t('dynamicToolRegistry', 'Dynamic Tool registry')
          : t('coreToolRegistry', 'core registry');
      const registered = Number.isInteger(toolsResult.total_registered) ? toolsResult.total_registered : null;
      const eligible = Number.isInteger(toolsResult.total_eligible) ? toolsResult.total_eligible : null;
      const selectedCount = Number.isInteger(toolsResult.total_selected) ? toolsResult.total_selected : null;
      const counts = [
        registered === null
          ? t('registeredCountUnknown', 'Registered count unavailable')
          : t('registeredCount', '{{count}} registered', { count: registered }),
        eligible === null
          ? t('eligibleCountUnknown', 'Eligibility not verified')
          : t('eligibleCount', '{{count}} eligible', { count: eligible }),
        selectedCount === null
          ? t('selectedCountUnknown', 'Selection not verified ({{count}} returned matches)', { count: total })
          : t('selectedCount', '{{count}} selected', { count: selectedCount }),
      ].join(' · ');
      const blocked = Array.isArray(toolsResult.blocked_matches) ? toolsResult.blocked_matches : [];
      let inner = '';
      if (total > 0) {
        const contextService = chat.services && chat.services.context;
        if (contextService && typeof contextService.renderAvailableToolsVisualization === 'function') {
          inner = contextService.renderAvailableToolsVisualization(toolsResult, {
            title:
              selectedCount === null
                ? t('returnedToolsTitle', 'Returned eligible matches')
                : t('selectedToolsTitle', 'Selected Tools'),
            categoriesOpen: false,
            includeDiagnostics: false,
          });
        } else {
          inner = `<div style="color: #555;">${escape(t('returnedToolsTitle', 'Returned eligible matches'))} (${total})</div>`;
        }
      } else if (registered === 0) {
        inner = `<div>${escape(t('noRegisteredTools', 'No tools registered in the {{registry}}.', { registry: sourceLabel }))}</div>`;
      } else {
        inner = `<div>${escape(t('noEligibleMatches', 'No eligible tool matches for this request. Registered tools may still be outside the current scope.'))}</div>`;
      }
      if (blocked.length) {
        // Metadata-only diagnostic: no callable schema or execution is added.
        inner += `<div class="workspace-tool-blocked-matches"><strong>${escape(t('blockedMatches', 'Blocked matches (not callable)'))} (${blocked.length})</strong><ul>`;
        for (const item of blocked.slice(0, 20)) {
          inner += `<li>${escape(item?.name || '')}: ${escape(item?.reason || t('scopeBlocked', 'Outside current scope'))}</li>`;
        }
        if (blocked.length > 20) {
          inner += `<li>${escape(t('additionalBlockedMatches', '{{count}} more blocked matches', { count: blocked.length - 20 }))}</li>`;
        }
        inner += '</ul></div>';
      }
      const block =
        `<br><details class="workspace-tool-diagnostics" style="margin: 6px 0;">` +
        `<summary style="cursor: pointer; color: #1565C0; font-weight: 600;">🧰 ${escape(sourceLabel)} · ${escape(counts)}</summary>` +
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

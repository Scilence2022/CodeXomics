class AgentActivityView {
  /**
   * Add a multi-agent-system activation message
   */
  static addMultiAgentActivationMessage(chat) {
    const messagesContainer = document.getElementById('chatMessages');
    if (!messagesContainer) return;
    const activationDiv = document.createElement('div');
    activationDiv.className = 'message system-message multi-agent-activation';
    // A quiet, centered status chip. This fires on every request while
    // multi-agent mode is on, so it stays out of the way; the agent roster and
    // coordination detail live in the Agent Activity panel instead.
    activationDiv.innerHTML =
      `<div class="multi-agent-chip">` +
      `<i class="fas fa-users-cog" aria-hidden="true"></i>` +
      `<span>Multi-Agent coordination active</span>` +
      `</div>`;

    messagesContainer.appendChild(activationDiv);

    // Add to Evolution data
    chat.addToEvolutionData({
      type: 'multi_agent_activation',
      timestamp: new Date().toISOString(),
      content: 'Multi-Agent System Activated',
      visible: true,
      metadata: {
        source: 'multi_agent_system',
        requestId: chat.conversationState.currentRequestId,
        step: 'system_activation',
      },
    });

    if (chat.autoScrollToBottom) {
      messagesContainer.scrollTop = messagesContainer.scrollHeight;
    }
  }

  /**
   * Add an agent-decision message
   */
  static addAgentDecisionMessage(chat, agentName, toolName, reasoning, parameters = {}) {
    const messagesContainer = document.getElementById('chatMessages');
    if (!messagesContainer) return;
    const decisionDiv = document.createElement('div');
    decisionDiv.className = 'message assistant-message agent-decision';
    const decisionHtml = `
            <div class="message-content">
                <div class="agent-decision-content">
                    <div class="agent-header">
                        <div class="agent-icon">${chat.getAgentIcon(agentName)}</div>
                        <div class="agent-info">
                            <div class="agent-name">${agentName}</div>
                            <div class="agent-action">Selected for: <strong>${toolName}</strong></div>
                        </div>
                        <div class="agent-status">
                            <span class="status-dot processing"></span>
                            <span class="status-text">Processing</span>
                        </div>
                    </div>
                    <div class="agent-reasoning">
                        <div class="reasoning-label">Decision Reasoning:</div>
                        <div class="reasoning-text">${reasoning}</div>
                    </div>
                    ${
                      Object.keys(parameters).length > 0
                        ? `
                        <div class="agent-parameters">
                            <div class="parameters-label">Parameters:</div>
                            <div class="parameters-content">
                                <pre><code>${JSON.stringify(parameters, null, 2)}</code></pre>
                            </div>
                        </div>
                    `
                        : ''
                    }
                </div>
            </div>
        `;

    decisionDiv.innerHTML = messagesContainer.hasAttribute('data-workspace-benchmark')
      ? window.SanitizeService.sanitizeChatActivity(decisionHtml)
      : decisionHtml;
    messagesContainer.appendChild(decisionDiv);

    // Add to Evolution data
    chat.addToEvolutionData({
      type: 'agent_decision',
      timestamp: new Date().toISOString(),
      content: {
        agentName,
        toolName,
        reasoning,
        parameters,
      },
      visible: true,
      metadata: {
        source: 'multi_agent_system',
        requestId: chat.conversationState.currentRequestId,
        step: 'agent_selection',
        agentName,
        toolName,
      },
    });

    // Update status after a short delay to show completion
    setTimeout(() => {
      const statusDot = decisionDiv.querySelector('.status-dot');
      const statusText = decisionDiv.querySelector('.status-text');
      if (statusDot && statusText) {
        statusDot.className = 'status-dot completed';
        statusText.textContent = 'Completed';
      }
    }, 2000);

    if (chat.autoScrollToBottom) {
      messagesContainer.scrollTop = messagesContainer.scrollHeight;
    }
  }

  /**
   * Add an agent-execution-result message
   */
  static addAgentExecutionResult(chat, agentName, toolName, result, executionTime) {
    const messagesContainer = document.getElementById('chatMessages');
    if (!messagesContainer) return;
    const resultDiv = document.createElement('div');
    resultDiv.className = 'message assistant-message agent-result';
    const resultHtml = `
            <div class="message-content">
                <div class="agent-result-content">
                    <div class="agent-result-header">
                        <div class="agent-icon">${chat.getAgentIcon(agentName)}</div>
                        <div class="agent-info">
                            <div class="agent-name">${agentName}</div>
                            <div class="agent-action">Executed: <strong>${toolName}</strong></div>
                            <div class="execution-time">⏱️ ${executionTime}ms</div>
                        </div>
                        <div class="agent-status">
                            <span class="status-dot completed"></span>
                            <span class="status-text">Success</span>
                        </div>
                    </div>
                    <div class="agent-result-data">
                        <div class="result-label">Execution Result:</div>
                        <div class="result-content">${chat.formatAgentResult(result)}</div>
                    </div>
                </div>
            </div>
        `;

    resultDiv.innerHTML = messagesContainer.hasAttribute('data-workspace-benchmark')
      ? window.SanitizeService.sanitizeChatActivity(resultHtml)
      : resultHtml;
    messagesContainer.appendChild(resultDiv);

    // Add to Evolution data
    chat.addToEvolutionData({
      type: 'agent_execution_result',
      timestamp: new Date().toISOString(),
      content: {
        agentName,
        toolName,
        result,
        executionTime,
      },
      visible: true,
      metadata: {
        source: 'multi_agent_system',
        requestId: chat.conversationState.currentRequestId,
        step: 'execution_complete',
        agentName,
        toolName,
        executionTime,
      },
    });

    if (chat.autoScrollToBottom) {
      messagesContainer.scrollTop = messagesContainer.scrollHeight;
    }
  }

  /**
   * Get the agent icon
   */
  static getAgentIcon(agentName) {
    const agentIcons = {
      'Navigation Agent': '🧭',
      'Analysis Agent': '📊',
      'Data Agent': '💾',
      'Sequence Agent': '🧬',
      'Protein Agent': '⚛️',
      'Network Agent': '🌐',
      'External Agent': '🔗',
      'Plugin Agent': '🔌',
    };
    return agentIcons[agentName] || '🤖';
  }

  /**
   * Format the agent execution result
   */
  static formatAgentResult(result) {
    if (typeof result === 'string') {
      return result;
    } else if (typeof result === 'object') {
      return `<pre><code>${JSON.stringify(result, null, 2)}</code></pre>`;
    } else {
      return String(result);
    }
  }

  /**
   * Determine the responsible agent from the tool name
   */
  static getAgentForTool(toolName) {
    const toolAgentMap = {
      // Navigation Agent - navigation and positioning
      navigate_to_position: 'Navigation Agent',
      open_new_view: 'Navigation Agent',
      scroll_left: 'Navigation Agent',
      scroll_right: 'Navigation Agent',
      zoom_in: 'Navigation Agent',
      zoom_out: 'Navigation Agent',
      zoom_to_gene: 'Navigation Agent',
      bookmark_position: 'Navigation Agent',
      get_bookmarks: 'Navigation Agent',
      save_view_state: 'Navigation Agent',
      restore_view_state: 'Navigation Agent',
      get_current_state: 'Navigation Agent',
      get_current_region: 'Navigation Agent',
      jump_to_gene: 'Navigation Agent',
      select_gene: 'Navigation Agent',
      select_sequence_region: 'Navigation Agent',

      // Analysis Agent - data analysis and statistics
      compare_regions: 'Analysis Agent',
      codon_usage_analysis: 'Analysis Agent',
      analyze_codon_usage: 'Analysis Agent',
      calculate_entropy: 'Analysis Agent',
      calculate_melting_temp: 'Analysis Agent',
      calculate_molecular_weight: 'Analysis Agent',
      predict_promoter: 'Analysis Agent',
      predict_rbs: 'Analysis Agent',
      predict_terminator: 'Analysis Agent',
      find_similar_sequences: 'Analysis Agent',

      // Data Agent - data management and export
      export_data: 'Data Agent',
      capture_snapshot: 'Data Agent',
      open_image_file: 'Data Agent',
      export_region_features: 'Data Agent',
      get_file_info: 'Data Agent',
      get_genome_info: 'Data Agent',
      get_chromosome_list: 'Data Agent',
      get_track_status: 'Data Agent',
      add_track: 'Data Agent',
      add_variant: 'Data Agent',

      // Sequence Agent - sequence analysis
      get_sequence: 'Sequence Agent',
      translate_sequence: 'Sequence Agent',
      translate_dna: 'Sequence Agent',
      calculate_gc_content: 'Sequence Agent',
      compute_gc: 'Sequence Agent',
      calc_region_gc: 'Sequence Agent',
      reverse_complement: 'Sequence Agent',
      find_restriction_sites: 'Sequence Agent',
      virtual_digest: 'Sequence Agent',
      get_upstream_region: 'Sequence Agent',
      get_downstream_region: 'Sequence Agent',
      search_sequence_motif: 'Sequence Agent',

      // Protein Agent - protein-related
      open_protein_viewer: 'Protein Agent',
      fetch_protein_structure: 'Protein Agent',
      search_pdb_structures: 'Protein Agent',
      get_pdb_details: 'Protein Agent',
      amino_acid_composition: 'Protein Agent',

      // Network Agent - network and external data
      blast_search: 'Network Agent',
      blast_sequence_from_region: 'Network Agent',
      get_blast_databases: 'Network Agent',
      batch_blast_search: 'Network Agent',
      advanced_blast_search: 'Network Agent',
      show_metabolic_pathway: 'Network Agent',
      find_pathway_genes: 'Network Agent',

      // External Agent - external tools and APIs
      search_features: 'External Agent',
      find_gene_by_name: 'External Agent',
      find_gene: 'External Agent', // legacy alias
      search_by_position: 'External Agent',
      search_motif: 'External Agent',
      search_pattern: 'External Agent',
      search_intergenic_regions: 'External Agent',
      get_nearby_features: 'External Agent',
      find_intergenic_regions: 'External Agent',

      // Plugin Agent - plugin features
      get_gene_details: 'Plugin Agent',
      get_operons: 'Plugin Agent',
      create_annotation: 'Plugin Agent',
      add_annotation: 'Plugin Agent',
      edit_annotation: 'Plugin Agent',
      delete_annotation: 'Plugin Agent',
      batch_create_annotations: 'Plugin Agent',
      merge_annotations: 'Plugin Agent',
      toggle_track: 'Plugin Agent',
      toggle_annotation_track: 'Plugin Agent',
    };

    return toolAgentMap[toolName] || 'System Agent';
  }

  /**
   * Generate the agent's decision reasoning
   */
  static getAgentReasoning(chat, toolName, parameters) {
    const agentName = chat.getAgentForTool(toolName);

    const reasoningTemplates = {
      'Navigation Agent': `This tool requires navigation and positioning capabilities. ${agentName} specializes in spatial operations and view management, making it the optimal choice for coordinate-based tasks.`,
      'Analysis Agent': `This tool involves data analysis and statistical computation. ${agentName} is designed for analytical operations and pattern recognition, ensuring accurate and efficient processing.`,
      'Data Agent': `This tool handles data management and export operations. ${agentName} is optimized for file operations and data transformation, providing reliable data handling capabilities.`,
      'Sequence Agent': `This tool performs sequence analysis and manipulation. ${agentName} is specialized in DNA/RNA sequence processing and bioinformatics algorithms.`,
      'Protein Agent': `This tool deals with protein structure and function analysis. ${agentName} is designed for structural biology and protein-related computations.`,
      'Network Agent': `This tool requires external database access and network operations. ${agentName} is optimized for API calls and external data retrieval.`,
      'External Agent': `This tool involves search and discovery operations. ${agentName} is specialized in information retrieval and pattern matching across datasets.`,
      'Plugin Agent': `This tool utilizes plugin functionality and annotation systems. ${agentName} is designed to manage plugin integrations and annotation workflows.`,
      'System Agent': `This tool requires general system operations. ${agentName} provides standard execution capabilities for system-level tasks.`,
    };

    return reasoningTemplates[agentName] || reasoningTemplates['System Agent'];
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = AgentActivityView;
} else {
  window.AgentActivityView = AgentActivityView;
}

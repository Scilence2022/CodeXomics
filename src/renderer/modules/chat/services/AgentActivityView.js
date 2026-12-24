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
                            <span class="status-dot"></span>
                            <span class="status-text">Selected (execution unverified)</span>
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

    // Selection is not execution evidence. Leave this historical card as a
    // selection receipt; the actual result has its own card and status.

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
    // A returned payload is not proof of success unless the actual receipt
    // reports an outcome. Even a reported success is not task completion.
    const reported = result && typeof result === 'object' ? result.success : undefined;
    const statusLabel = reported === true ? 'Reported success' : reported === false ? 'Reported failure' : 'Outcome not verified';
    const statusClass = reported === true ? ' completed' : '';
    const resultHtml = `
            <div class="message-content">
                <div class="agent-result-content">
                    <div class="agent-result-header">
                        <div class="agent-icon">${chat.getAgentIcon(agentName)}</div>
                        <div class="agent-info">
                            <div class="agent-name">${agentName}</div>
                            <div class="agent-action">Result for: <strong>${toolName}</strong></div>
                            <div class="execution-time">⏱️ ${executionTime}ms</div>
                        </div>
                        <div class="agent-status">
                            <span class="status-dot${statusClass}"></span>
                            <span class="status-text">${statusLabel}</span>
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
      'Deep Research Agent': '🔬',
      'Coordinator Agent': '🎯',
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
  static getAgentForTool(chat, toolName, parameters = {}) {
    const agent = chat.agentSystemEnabled && chat.multiAgentSystem?.getAgentForTool(toolName, parameters);
    return agent ? agent.name.replace(/([a-z])([A-Z])/g, '$1 $2') : 'System Agent';
  }

  static getAgentReasoning(chat, toolName, parameters) {
    const agentName = chat.getAgentForTool(toolName, parameters);
    return agentName === 'System Agent'
      ? 'No specialized agent selected. Using standard tool dispatch.'
      : `${agentName} is enabled and supports this tool with the supplied parameters.`;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = AgentActivityView;
} else {
  window.AgentActivityView = AgentActivityView;
}

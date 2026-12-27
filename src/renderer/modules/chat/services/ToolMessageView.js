class ToolMessageView {
  /**
   * Add a tool-call message
   */
  static async addToolCallMessage(chat, toolsToExecute) {
    // Add to Evolution data first (always record tool calls)
    chat.addToEvolutionData({
      type: 'tool_calls',
      timestamp: new Date().toISOString(),
      content: toolsToExecute,
      visible: chat.showToolCalls,
      metadata: {
        source: 'tool_execution',
        requestId: chat.conversationState.currentRequestId,
        toolCount: toolsToExecute.length,
        toolNames: toolsToExecute.map(t => t.tool_name),
      },
    });

    // Check whether tool-call display is enabled
    if (!chat.showToolCalls) {
      return;
    }

    // Get the source info for each tool
    const toolsWithSource = await Promise.all(
      toolsToExecute.map(async tool => {
        const source = await chat.getToolSource(tool.tool_name);
        return { ...tool, source };
      })
    );

    const toolList = toolsWithSource
      .map(tool => {
        let toolDisplay = `• <strong>${tool.tool_name}</strong>`;

        // Show the agent info (if enabled)
        if (chat.agentSystemEnabled && chat.agentSystemSettings.showAgentInfo && chat.multiAgentSystem) {
          try {
            if (typeof chat.multiAgentSystem.getAgentForTool === 'function') {
              const agentInfo = chat.multiAgentSystem.getAgentForTool(tool.tool_name, tool.parameters);
              if (agentInfo) {
                toolDisplay += ` <span class="agent-info" style="color: #4CAF50; font-size: 0.9em;"><i class="fas fa-robot"></i>[${agentInfo.name}]</span>`;
              }
            } else {
              console.warn('multiAgentSystem.getAgentForTool is not a function');
            }
          } catch (error) {
            console.error('Error getting agent info for tool:', tool.tool_name, error);
          }
        }

        // Show the source info (if enabled)
        if (chat.showToolCallSource && tool.source) {
          const sourceColor = chat.getSourceColor(tool.source.type);
          toolDisplay += ` <span style="color: ${sourceColor}; font-size: 0.9em;">[${tool.source.display}]</span>`;
        }

        // Show the parameters
        const paramsStr = JSON.stringify(tool.parameters, null, 2);
        toolDisplay += `<br>&nbsp;&nbsp;<em>Parameters:</em> <code style="font-size: 0.8em;">${paramsStr}</code>`;

        return toolDisplay;
      })
      .join('<br><br>');

    chat.updateThinkingMessage(`⚡ Executing tool calls:<br><br>${toolList}`);
  }

  /**
   * Get the tool source info
   */
  static async getToolSource(chat, toolName) {
    try {
      // Check whether it's an MCP server tool
      const allMCPTools = chat.mcpServerManager.getAllAvailableTools();
      const mcpTool = allMCPTools.find(t => t.name === toolName);

      if (mcpTool) {
        return {
          type: 'mcp',
          display: `MCP: ${mcpTool.serverName}`,
          serverId: mcpTool.serverId,
          serverName: mcpTool.serverName,
        };
      }

      // Check whether it's a plugin function
      if (chat.pluginFunctionCallsIntegrator && chat.pluginFunctionCallsIntegrator.isPluginFunction(toolName)) {
        return {
          type: 'plugin',
          display: 'Plugin Function',
          source: 'plugin-system',
        };
      }

      // Check whether it's a built-in local function - use FunctionCallsOrganizer for the full list
      if (chat.smartExecutor && chat.smartExecutor.organizer) {
        const category = chat.smartExecutor.organizer.getFunctionCategory(toolName);
        if (category) {
          // Tool found in FunctionCallsOrganizer - it's a local/internal tool
          return {
            type: 'local',
            display: 'Internal Function',
            source: 'genome-ai-studio',
            category: category.name,
            priority: category.priority,
          };
        }
      }

      // Fallback: Check builtin_tools_integration for database and other built-in tools
      if (chat.builtInTools && chat.builtInTools.builtInToolsMap) {
        const builtInTool = chat.builtInTools.builtInToolsMap.get(toolName);
        if (builtInTool) {
          return {
            type: 'local',
            display: 'Built-in Tool',
            source: 'genome-ai-studio',
            category: builtInTool.category,
            priority: builtInTool.priority,
          };
        }
      }

      // Unknown tool
      return {
        type: 'unknown',
        display: 'Unknown Source',
        source: 'unknown',
      };
    } catch (error) {
      console.warn(`Failed to get source for tool ${toolName}:`, error);
      return {
        type: 'error',
        display: 'Source Error',
        source: 'error',
      };
    }
  }

  /**
   * Get the colors for different source types
   */
  static getSourceColor(sourceType) {
    const colors = {
      mcp: '#2196F3', // blue - MCP server
      plugin: '#FF9800', // orange - plugin
      local: '#4CAF50', // green - built-in function
      unknown: '#9E9E9E', // gray - unknown
      error: '#F44336', // red - error
    };

    return colors[sourceType] || colors['unknown'];
  }

  /**
   * Remove the thinking-process message (the original method is kept for special cases)
   */
  static removeThinkingMessages() {
    // Remove all thinking-process messages
    const thinkingDivs = document.querySelectorAll('.thinking-process');
    thinkingDivs.forEach(thinkingDiv => {
      // Add a fade-out animation
      thinkingDiv.style.transition = 'opacity 0.5s ease-out';
      thinkingDiv.style.opacity = '0';

      setTimeout(() => {
        if (thinkingDiv.parentNode) {
          thinkingDiv.parentNode.removeChild(thinkingDiv);
        }
      }, 500);
    });
  }

  /**
   * Add the tool-execution-result display
   */
  static addToolResultMessage(chat, toolResults) {
    if (!chat.services || !chat.services.context) {
      console.error('[ChatManager] context not initialized');
      return;
    }
    return chat.services.context.addToolResultMessage(toolResults);
  }

  /**
   * Format the tool-result data display
   */
  static formatToolResultData(chat, data) {
    if (!data) return 'No data available';

    try {
      // If it's a string, try to parse it as JSON
      if (typeof data === 'string') {
        try {
          data = JSON.parse(data);
        } catch {
          // If it's not JSON, show the string directly
          return `<pre>${chat.escapeHtml(data)}</pre>`;
        }
      }

      // If it's an array
      if (Array.isArray(data)) {
        if (data.length === 0) {
          return '<em>Empty array</em>';
        }

        // If the array elements are objects, create a table
        if (typeof data[0] === 'object' && data[0] !== null) {
          return chat.formatArrayAsTable(data);
        } else {
          return `<pre>${chat.escapeHtml(JSON.stringify(data, null, 2))}</pre>`;
        }
      }

      // If it's an object
      if (typeof data === 'object' && data !== null) {
        return chat.formatObjectAsKeyValue(data);
      }

      // Show other types directly
      return `<pre>${chat.escapeHtml(String(data))}</pre>`;
    } catch (error) {
      console.warn('Error formatting tool result data:', error);
      return `<pre>${chat.escapeHtml(JSON.stringify(data, null, 2))}</pre>`;
    }
  }

  /**
   * Format an array as a table
   */
  static formatArrayAsTable(chat, array) {
    if (array.length === 0) return '<em>Empty array</em>';

    const sample = array[0];
    const keys = Object.keys(sample);

    let table = '<table style="width: 100%; border-collapse: collapse; margin: 4px 0;">';

    // Table header
    table += '<thead><tr>';
    keys.forEach(key => {
      table += `<th style="border: 1px solid #ddd; padding: 4px 8px; background: #f0f0f0; text-align: left;">${chat.escapeHtml(key)}</th>`;
    });
    table += '</tr></thead>';

    // Table body
    table += '<tbody>';
    array.slice(0, 100).forEach(item => {
      // Limit the display to the first 100 rows
      table += '<tr>';
      keys.forEach(key => {
        const value = item[key];
        const displayValue = value !== null && value !== undefined ? String(value) : '';
        table += `<td style="border: 1px solid #ddd; padding: 4px 8px; max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;" title="${chat.escapeHtml(displayValue)}">${chat.escapeHtml(displayValue)}</td>`;
      });
      table += '</tr>';
    });
    table += '</tbody>';
    table += '</table>';

    if (array.length > 100) {
      table += `<div style="margin-top: 8px; color: #666; font-size: 0.8em;">... and ${array.length - 100} more items</div>`;
    }

    return table;
  }

  /**
   * Format an object as key-value pairs
   */
  static formatObjectAsKeyValue(chat, obj) {
    let html = '<div style="font-family: monospace;">';

    for (const [key, value] of Object.entries(obj)) {
      html += '<div style="margin: 4px 0; padding: 2px 0; border-bottom: 1px solid #eee;">';
      html += `<strong style="color: #2196F3;">${chat.escapeHtml(key)}:</strong> `;

      if (value === null || value === undefined) {
        html += '<em style="color: #999;">null</em>';
      } else if (typeof value === 'object') {
        // Recursively handle nested objects, but limit the depth
        html += '<br><div style="margin-left: 16px; font-size: 0.9em;">';
        if (Array.isArray(value)) {
          html += `<em>Array(${value.length})</em>: `;
          if (value.length <= 5) {
            html += chat.escapeHtml(JSON.stringify(value));
          } else {
            html += chat.escapeHtml(
              `[${value
                .slice(0, 3)
                .map(v => JSON.stringify(v))
                .join(', ')}, ... ${value.length - 3} more]`
            );
          }
        } else {
          const keys = Object.keys(value);
          html += `<em>Object(${keys.length} keys)</em>: {${keys
            .slice(0, 3)
            .map(k => chat.escapeHtml(k))
            .join(', ')}${keys.length > 3 ? ', ...' : ''}}`;
        }
        html += '</div>';
      } else if (typeof value === 'string' && value.length > 100) {
        // Truncate long strings for display
        html += `<span title="${chat.escapeHtml(value)}">${chat.escapeHtml(value.substring(0, 100))}...</span>`;
      } else {
        html += chat.escapeHtml(String(value));
      }

      html += '</div>';
    }

    html += '</div>';
    return html;
  }

  /**
   * HTML escaping
   */
  static escapeHtml(text) {
    if (text === null || text === undefined) {
      return '';
    }
    return String(text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ToolMessageView;
} else {
  window.ToolMessageView = ToolMessageView;
}

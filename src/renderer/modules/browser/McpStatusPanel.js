class McpStatusPanel {
  // MCP Server Control Methods for Built-in Server
  static async initializeMCPServerStatus(browser) {
    try {
      await browser.updateMCPServerStatus();

      const refreshStatus = () => {
        if (document.visibilityState === 'visible') {
          browser.updateMCPServerStatus();
        }
      };

      browser.mcpStatusInterval = setInterval(refreshStatus, 15000);
      document.addEventListener('visibilitychange', refreshStatus);
    } catch (error) {
      console.error('Error initializing MCP server status:', error);
    }
  }
  static async updateMCPServerStatus(browser) {
    try {
      // Check both the main process server and the chat manager connections
      const mainProcessResult = await ipcRenderer.invoke('mcp-server-status');

      // Check if ChatManager has connections to the built-in server
      let hasActiveConnections = false;
      if (browser.chatManager?.mcpServerManager) {
        const connectedCount = browser.chatManager.mcpServerManager.getConnectedServersCount();
        hasActiveConnections = connectedCount > 0;

        // Check specifically for genome-studio server connection
        const genomeStudioServer = browser.chatManager.mcpServerManager.getServer('genome-studio');
        const isGenomeStudioConnected =
          genomeStudioServer && browser.chatManager.mcpServerManager.activeServers.has('genome-studio');

        if (isGenomeStudioConnected) {
          hasActiveConnections = true;
        }
      }

      // If main process says running OR we have active connections, show as running
      if (mainProcessResult.isRunning || hasActiveConnections) {
        browser.setMCPServerUIStatus('running', {
          httpPort: 3000,
          wsPort: 3001,
          connectedClients: hasActiveConnections ? 1 : 0,
        });
      } else {
        browser.setMCPServerUIStatus(mainProcessResult.status, mainProcessResult);
      }
    } catch (error) {
      console.error('Error checking MCP server status:', error);
      browser.setMCPServerUIStatus('stopped');
    }
  }
  static setMCPServerUIStatus(status, info = {}) {
    const btn = document.getElementById('mcpServerBtn');
    const statusText = document.getElementById('mcpServerStatus');
    const statusIndicator = document.getElementById('mcpStatusIndicator');
    const statusDot = statusIndicator?.querySelector('.status-dot');
    const statusTextElement = statusIndicator?.querySelector('.status-text');

    if (btn) {
      btn.classList.remove('starting', 'running', 'stopping');
    }
    if (statusDot) {
      statusDot.classList.remove('status-stopped', 'status-starting', 'status-running', 'status-stopping');
    }

    switch (status) {
      case 'stopped':
        if (statusText) statusText.textContent = 'Start';
        if (statusTextElement) statusTextElement.textContent = 'Stopped';
        if (statusDot) statusDot.classList.add('status-stopped');
        if (btn) {
          btn.disabled = false;
          btn.title = 'Start Unified Claude MCP Server';
        }
        break;
      case 'starting':
        if (statusText) statusText.textContent = 'Starting...';
        if (statusTextElement) statusTextElement.textContent = 'Starting';
        if (statusDot) statusDot.classList.add('status-starting');
        if (btn) {
          btn.classList.add('starting');
          btn.disabled = true;
          btn.title = 'Unified Claude MCP Server is starting...';
        }
        break;
      case 'running': {
        if (statusText) statusText.textContent = 'Stop';
        const connectedText = info.connectedClients
          ? ` (${info.connectedClients} client${info.connectedClients !== 1 ? 's' : ''})`
          : '';
        if (statusTextElement) statusTextElement.textContent = `Running${connectedText}`;
        if (statusDot) statusDot.classList.add('status-running');
        const serverTypeText = info.serverType === 'unified-claude-mcp' ? 'Unified Claude MCP Server' : 'MCP Server';
        if (btn) {
          btn.classList.add('running');
          btn.disabled = false;
          btn.title = `Stop ${serverTypeText} (Connect MCP Client to: http://localhost:${info.httpPort || 3000}/mcp)${connectedText}`;
        }
        break;
      }
      case 'stopping':
        if (statusText) statusText.textContent = 'Stopping...';
        if (statusTextElement) statusTextElement.textContent = 'Stopping';
        if (statusDot) statusDot.classList.add('status-stopping');
        if (btn) {
          btn.classList.add('stopping');
          btn.disabled = true;
          btn.title = 'Unified Claude MCP Server is stopping...';
        }
        break;
    }
  }
  static async toggleMCPBridge(browser) {
    const toggle = document.getElementById('mcpServerToggle');
    if (!toggle) return;

    if (!browser.mcpBridge) {
      console.warn('⚠️ MCPBridge not initialized');
      browser.initializeMCPBridge();
      return;
    }

    if (toggle.checked) {
      console.log('🔌 Connecting MCP Bridge...');
      browser.mcpBridge.start();
      browser.showNotification('MCP Bridge connection enabled', 'info');
    } else {
      console.log('🔌 Disconnecting MCP Bridge...');
      browser.mcpBridge.stop();
      browser.updateMCPBridgeUI(false);
      browser.showNotification('MCP Bridge connection disabled', 'info');
    }

    // Persist the toggle state
    if (browser.configManager) {
      browser.configManager.set('mcpBridgeEnabled', toggle.checked);
    }
  }
  static updateMCPBridgeUI(browser, connected) {
    const dot = document.getElementById('mcpBridgeStatusDot');
    const toggle = document.getElementById('mcpServerToggle');
    const container = document.querySelector('.mcp-server-toggle-container');

    if (dot) {
      if (connected) {
        dot.classList.add('connected');
      } else {
        dot.classList.remove('connected');
      }
    }

    if (toggle) {
      // Don't change checked state if it was user-initiated via toggleMCPBridge
      // But ensure it matches if we got an external status change
      if (connected && !toggle.checked) {
        toggle.checked = true;
        // Persist the state change from external source
        if (browser.configManager) {
          browser.configManager.set('mcpBridgeEnabled', true);
        }
      }
    }

    if (container) {
      container.title = connected
        ? 'CodeXomics MCP Bridge: CONNECTED (Tools available to third-party callers)'
        : 'CodeXomics MCP Bridge: DISCONNECTED (Connect to enable external tools)';
    }
  }
  static async toggleLocalMCPServer(browser) {
    try {
      const statusResult = await ipcRenderer.invoke('mcp-server-status');

      // Check if we have active connections through ChatManager
      let hasActiveConnections = false;
      if (browser.chatManager?.mcpServerManager) {
        const connectedCount = browser.chatManager.mcpServerManager.getConnectedServersCount();
        hasActiveConnections = connectedCount > 0;

        // Check specifically for genome-studio server connection
        const genomeStudioServer = browser.chatManager.mcpServerManager.getServer('genome-studio');
        const isGenomeStudioConnected =
          genomeStudioServer && browser.chatManager.mcpServerManager.activeServers.has('genome-studio');

        if (isGenomeStudioConnected) {
          hasActiveConnections = true;
        }
      }

      const isCurrentlyRunning = statusResult.isRunning || hasActiveConnections;

      if (isCurrentlyRunning) {
        // Stop the server and disconnect clients
        browser.setMCPServerUIStatus('stopping');

        // Disconnect from ChatManager first if connected
        if (hasActiveConnections && browser.chatManager?.mcpServerManager) {
          browser.chatManager.mcpServerManager.disconnectAll();
        }

        const result = await ipcRenderer.invoke('mcp-server-stop');

        if (result.success) {
          browser.showNotification('MCP Server stopped successfully', 'success');
        } else {
          browser.showNotification(`Failed to stop MCP Server: ${result.message}`, 'error');
        }
      } else {
        // Start the server
        browser.setMCPServerUIStatus('starting');
        const result = await ipcRenderer.invoke('mcp-server-start');

        if (result.success) {
          const serverTypeText =
            result.serverType === 'unified-claude-mcp' ? 'Unified Claude MCP Server' : 'MCP Server';
          browser.showNotification(
            `${serverTypeText} started successfully! MCP Client can connect via custom connector: http://localhost:${result.httpPort}/mcp`,
            'success'
          );

          // Auto-connect the ChatManager to the built-in server after starting (only if auto-activation is allowed)
          const currentSettings = browser.configManager
            ? browser.configManager.get('mcpSettings', { allowAutoActivation: false })
            : { allowAutoActivation: false };

          if (currentSettings.allowAutoActivation) {
            // For unified RPC server, no WebSocket connection needed
            // The RPC interface is automatically available when the server starts
            console.log('✅ Unified Claude MCP Server RPC interface is ready');
          }
        } else {
          browser.showNotification(`Failed to start MCP Server: ${result.message}`, 'error');
        }
      }

      // Update status after action
      setTimeout(() => {
        browser.updateMCPServerStatus();
      }, 1500);
    } catch (error) {
      console.error('Error toggling MCP server:', error);
      browser.showNotification(`Error controlling MCP Server: ${error.message}`, 'error');
      browser.setMCPServerUIStatus('stopped');
    }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = McpStatusPanel;
} else {
  window.McpStatusPanel = McpStatusPanel;
}

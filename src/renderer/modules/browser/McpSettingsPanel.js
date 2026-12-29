/* global notify */
class McpSettingsPanel {
  static showMCPSettingsModal(browser) {
    const modal = document.getElementById('mcpSettingsModal');
    if (modal) {
      // Load current settings with proper fallback
      const defaultSettings = {
        allowAutoActivation: false, // NEW: Default to false (disabled)
        autoConnect: false,
        serverUrl: 'ws://localhost:3001',
        reconnectDelay: 5,
      };

      const mcpSettings = browser.configManager
        ? browser.configManager.get('mcpSettings', defaultSettings)
        : defaultSettings;

      // Populate modal fields
      document.getElementById('mcpAllowAutoActivation').checked = mcpSettings.allowAutoActivation;
      document.getElementById('mcpAutoConnect').checked = mcpSettings.autoConnect;
      document.getElementById('mcpServerUrl').value = mcpSettings.serverUrl;
      document.getElementById('mcpReconnectDelay').value = mcpSettings.reconnectDelay;

      // Populate new server management interface
      browser.populateMCPServersList();
      browser.populateMCPToolsList();

      // Update connection status
      browser.updateMCPConnectionStatus();

      // Setup modal event listeners if not already done
      browser.setupMCPModalListeners();

      // Reset drag position so modal re-centers on open
      if (window.modalDragManager) {
        window.modalDragManager.resetPosition('#mcpSettingsModal');
      }

      // Show modal
      modal.classList.add('show');
    }
  }
  static setupMCPModalListeners(browser) {
    const modal = document.getElementById('mcpSettingsModal');
    if (!modal || modal.hasAttribute('data-listeners-setup')) return;

    modal.setAttribute('data-listeners-setup', 'true');

    // Save settings button
    document.getElementById('saveMCPSettingsBtn')?.addEventListener('click', () => {
      browser.saveMCPSettings();
    });

    // Add Server button - NEW
    document.getElementById('addMcpServerBtn')?.addEventListener('click', () => {
      browser.showAddServerModal();
    });

    // JSON Import/Export buttons
    document.getElementById('importJsonServersBtn')?.addEventListener('click', () => {
      browser.showJsonImportModal();
    });

    document.getElementById('exportJsonServersBtn')?.addEventListener('click', e => {
      e.stopPropagation();
      browser.toggleExportDropdown();
    });

    // Export dropdown options
    document.querySelectorAll('#mcpExportDropdownMenu .export-option').forEach(option => {
      option.addEventListener('click', e => {
        e.stopPropagation();
        const format = e.currentTarget.dataset.format;
        browser.exportJsonServers(format);
        browser.hideExportDropdown();
      });
    });

    document.getElementById('exportJsonServersBtn')?.parentElement?.addEventListener('keydown', e => {
      const button = document.getElementById('exportJsonServersBtn');
      if (e.key === 'Escape' && button?.getAttribute('aria-expanded') === 'true') {
        e.stopPropagation();
        browser.hideExportDropdown();
        button.focus();
      }
    });

    // Close dropdown when clicking outside
    document.addEventListener('click', () => {
      browser.hideExportDropdown();
    });

    // Legacy connect/disconnect buttons
    document.getElementById('mcpConnectBtn')?.addEventListener('click', () => {
      if (browser.chatManager) {
        browser.chatManager.setupMCPConnection();
      }
    });

    document.getElementById('mcpDisconnectBtn')?.addEventListener('click', () => {
      if (browser.chatManager) {
        browser.chatManager.disconnectMCP();
      }
    });

    // New server management buttons
    document.getElementById('mcpConnectAllBtn')?.addEventListener('click', () => {
      browser.connectAllMCPServers();
    });

    document.getElementById('mcpDisconnectAllBtn')?.addEventListener('click', () => {
      browser.disconnectAllMCPServers();
    });

    document.getElementById('mcpRefreshServersBtn')?.addEventListener('click', () => {
      browser.populateMCPServersList();
      browser.updateMCPConnectionStatus();
      browser.populateMCPToolsList();
    });

    // JSON Import modal event listeners
    const jsonImportModal = document.getElementById('jsonImportModal');
    if (jsonImportModal) {
      // Tab switching
      document.getElementById('fileImportTab')?.addEventListener('click', () => {
        browser.switchJsonImportTab('file');
      });

      document.getElementById('textImportTab')?.addEventListener('click', () => {
        browser.switchJsonImportTab('text');
      });

      // File input change
      document.getElementById('jsonFileInput')?.addEventListener('change', e => {
        browser.handleJsonFileSelect(e);
      });

      // Process import button
      document.getElementById('processImportBtn')?.addEventListener('click', () => {
        browser.processJsonImport();
      });
    }

    // Add Server modal event listeners
    const addServerModal = document.getElementById('mcpServerEditModal');
    if (addServerModal) {
      // Save server button - add event listener
      document.getElementById('saveServerBtn')?.addEventListener('click', e => {
        e.preventDefault();
        const editingServerId = document.getElementById('editingServerId').value;
        browser.saveServer(editingServerId || null);
      });

      // Test connection button
      document.getElementById('testServerConnectionBtn')?.addEventListener('click', () => {
        browser.testMCPServerConnectionFromForm();
      });

      // Close modal handlers for add server modal
      addServerModal.querySelectorAll('.modal-close').forEach(btn => {
        btn.addEventListener('click', () => {
          addServerModal.classList.remove('show');
        });
      });

      // Close modal only on close button click, not background
      addServerModal.addEventListener('click', e => {
        if (e.target.classList.contains('modal-close')) {
          addServerModal.classList.remove('show');
        }
      });
    }

    // Close modal handlers for main MCP settings modal
    modal.querySelectorAll('.modal-close').forEach(btn => {
      btn.addEventListener('click', () => {
        modal.classList.remove('show');
      });
    });

    // Close modal when clicking outside
    modal.addEventListener('click', e => {
      if (e.target.classList.contains('modal-close')) {
        modal.classList.remove('show');
      }
    });

    // Listen for server status changes to update UI
    if (browser.chatManager?.mcpServerManager) {
      browser.chatManager.mcpServerManager.on('serverConnected', () => {
        browser.populateMCPServersList();
        browser.updateMCPConnectionStatus();
        browser.populateMCPToolsList();
      });

      browser.chatManager.mcpServerManager.on('serverDisconnected', () => {
        browser.populateMCPServersList();
        browser.updateMCPConnectionStatus();
        browser.populateMCPToolsList();
      });

      browser.chatManager.mcpServerManager.on('serverAdded', () => {
        browser.populateMCPServersList();
        browser.updateMCPConnectionStatus();
      });

      browser.chatManager.mcpServerManager.on('serverRemoved', () => {
        browser.populateMCPServersList();
        browser.updateMCPConnectionStatus();
        browser.populateMCPToolsList();
      });

      browser.chatManager.mcpServerManager.on('toolsDiscovered', () => {
        browser.populateMCPToolsList();
      });
    }
  }
  static saveMCPSettings(browser) {
    const mcpSettings = {
      allowAutoActivation: document.getElementById('mcpAllowAutoActivation').checked,
      autoConnect: document.getElementById('mcpAutoConnect').checked,
      serverUrl: document.getElementById('mcpServerUrl').value.trim(),
      reconnectDelay: parseInt(document.getElementById('mcpReconnectDelay').value) || 5,
    };

    // Validate settings
    if (!mcpSettings.serverUrl) {
      notify('Please enter a valid MCP server URL');
      return;
    }

    if (mcpSettings.reconnectDelay < 1 || mcpSettings.reconnectDelay > 60) {
      notify('Reconnection delay must be between 1 and 60 seconds');
      return;
    }

    // Save settings if configManager is available
    if (browser.configManager) {
      browser.configManager.set('mcpSettings', mcpSettings);
    } else {
      console.warn('ConfigManager not available, settings not saved');
    }

    // Close modal
    document.getElementById('mcpSettingsModal').classList.remove('show');

    // Show confirmation (visible in both Settings Center and main window)
    if (typeof browser.showNotification === 'function') {
      browser.showNotification('MCP settings saved successfully', 'success');
    } else {
      browser.updateStatus('MCP settings saved successfully');
    }

    if (browser.isSettingsDocument) return true;

    // If auto-connect is now enabled and not currently connected, try to connect (only if auto-activation is allowed)
    if (
      mcpSettings.allowAutoActivation &&
      mcpSettings.autoConnect &&
      browser.chatManager &&
      !browser.chatManager.isConnected
    ) {
      browser.chatManager.setupMCPConnection();
    }

    // If auto-connect is disabled and currently connected, disconnect
    if (!mcpSettings.autoConnect && browser.chatManager && browser.chatManager.isConnected) {
      browser.chatManager.disconnectMCP();
    }
    return true;
  }

  // External MCP Servers Methods
  static populateMCPServersList(browser) {
    const serversList = document.getElementById('mcpServersList');
    if (!serversList) return;

    // Get servers from MCPServerManager
    const mcpManager = browser.chatManager?.mcpServerManager;
    if (!mcpManager) {
      serversList.innerHTML = '<div class="empty-state">MCPServerManager not available</div>';
      return;
    }

    const servers = mcpManager.getServerStatus(); // Use getServerStatus instead of getServers

    if (servers.length === 0) {
      serversList.innerHTML = '<div class="empty-state">No MCP servers configured</div>';
      return;
    }

    serversList.innerHTML = '';

    servers.forEach(server => {
      const serverItem = document.createElement('div');
      serverItem.className = 'server-item';
      serverItem.innerHTML = `
                <div class="server-info">
                    <div class="server-header">
                        <span class="server-name">${browser.escapeHtml(server.name)}</span>
                        <div class="server-status ${server.connected ? 'connected' : 'disconnected'}">
                            ${server.connected ? '●' : '○'}
                        </div>
                    </div>
                    <div class="server-details">
                        <span class="server-url">${browser.escapeHtml(server.url)}</span>
                        <span class="server-category">${browser.escapeHtml(server.category || 'general')}</span>
                        ${server.connected ? `<span class="tool-count">${server.toolCount} tools</span>` : ''}
                    </div>
                </div>
                <div class="server-actions">
                    <button class="btn-small ${server.enabled ? 'btn-secondary' : 'btn-primary'}"
                            onclick="genomeBrowser.toggleMCPServer('${server.id}')">
                        ${server.enabled ? 'Disable' : 'Enable'}
                    </button>
                    <button class="btn-small btn-secondary"
                            onclick="genomeBrowser.editMCPServer('${server.id}')">
                        Edit
                    </button>
                    ${
                      !server.isBuiltin
                        ? `<button class="btn-small btn-danger"
                            onclick="genomeBrowser.removeMCPServer('${server.id}')">
                        Remove
                    </button>`
                        : ''
                    }
                </div>
            `;
      serversList.appendChild(serverItem);
    });

    // Add "Add Server" button
    const addButton = document.createElement('button');
    addButton.className = 'btn btn-primary add-server-btn';
    addButton.textContent = '+ Add Server';
    addButton.onclick = () => browser.showAddServerModal();
    serversList.appendChild(addButton);
  }
  static populateMCPToolsList(browser) {
    const toolsList = document.getElementById('mcpToolsList');
    if (!toolsList) return;

    const mcpManager = browser.chatManager?.mcpServerManager;
    if (!mcpManager) {
      toolsList.innerHTML = '<div class="empty-state">MCPServerManager not available</div>';
      return;
    }

    const allTools = mcpManager.getAllAvailableTools(); // Use getAllAvailableTools instead of getAllTools

    if (allTools.length === 0) {
      toolsList.innerHTML = '<div class="empty-state">No tools available from connected servers</div>';
      return;
    }

    // Group tools by category
    const toolsByCategory = {};
    allTools.forEach(tool => {
      const category = tool.category || 'general';
      if (!toolsByCategory[category]) {
        toolsByCategory[category] = [];
      }
      toolsByCategory[category].push(tool);
    });

    toolsList.innerHTML = '';

    Object.entries(toolsByCategory).forEach(([category, tools]) => {
      const categorySection = document.createElement('div');
      categorySection.className = 'tools-category';
      categorySection.innerHTML = `
                <h4 class="category-title">${browser.escapeHtml(category)}</h4>
                <div class="tools-list">
                    ${tools
                      .map(
                        tool => `
                        <div class="tool-item">
                            <div class="tool-info">
                                <span class="tool-name">${browser.escapeHtml(tool.name)}</span>
                                <span class="tool-server">(${browser.escapeHtml(tool.serverName)})</span>
                            </div>
                            <div class="tool-description">${browser.escapeHtml(tool.description || 'No description')}</div>
                        </div>
                    `
                      )
                      .join('')}
                </div>
            `;
      toolsList.appendChild(categorySection);
    });
  }
  static updateMCPConnectionStatus(browser) {
    const statusTextElement = document.getElementById('mcpStatusText');
    const statusIconElement = document.getElementById('mcpStatusIcon');

    if (!statusTextElement || !statusIconElement) return;

    let statusText;
    let statusClass;

    const mcpManager = browser.chatManager?.mcpServerManager;
    if (!mcpManager) {
      statusText = 'MCPServerManager not available';
      statusClass = 'fas fa-circle status-none';
    } else {
      const servers = mcpManager.getServerStatus(); // Use getServerStatus instead of getServers
      const connectedCount = servers.filter(s => s.connected).length;
      const totalCount = servers.length;

      if (totalCount === 0) {
        statusText = 'No servers configured';
        statusClass = 'fas fa-circle status-none';
      } else if (connectedCount === 0) {
        statusText = `0/${totalCount} servers connected`;
        statusClass = 'fas fa-circle status-disconnected';
      } else if (connectedCount === totalCount) {
        statusText = `All ${totalCount} servers connected`;
        statusClass = 'fas fa-circle status-connected';
      } else {
        statusText = `${connectedCount}/${totalCount} servers connected`;
        statusClass = 'fas fa-circle status-partial';
      }
    }

    statusTextElement.textContent = statusText;
    statusIconElement.className = statusClass;
  }
  static showAddServerModal() {
    const modal = document.getElementById('mcpServerEditModal');
    if (!modal) return;

    // Clear form
    document.getElementById('serverName').value = '';
    document.getElementById('serverDescription').value = '';
    document.getElementById('serverUrl').value = '';
    document.getElementById('serverCategory').value = 'general';
    document.getElementById('serverEnabled').checked = true;
    document.getElementById('serverAutoConnect').checked = false;
    document.getElementById('serverApiKey').value = '';
    document.getElementById('serverReconnectDelay').value = '5';
    document.getElementById('serverCapabilities').value = '';
    document.getElementById('editingServerId').value = '';

    // Set modal title
    document.getElementById('mcpServerEditTitle').textContent = 'Add MCP Server';

    modal.classList.add('show');
  }
  static editMCPServer(browser, serverId) {
    const mcpManager = browser.chatManager?.mcpServerManager;
    if (!mcpManager) return;

    const server = mcpManager.getServer(serverId);
    if (!server) return;

    const modal = document.getElementById('mcpServerEditModal');
    if (!modal) return;

    // Populate form with server data
    document.getElementById('serverName').value = server.name;
    document.getElementById('serverDescription').value = server.description || '';
    document.getElementById('serverUrl').value = server.url;
    document.getElementById('serverCategory').value = server.category || 'general';
    document.getElementById('serverEnabled').checked = server.enabled;
    document.getElementById('serverAutoConnect').checked = server.autoConnect;
    document.getElementById('serverApiKey').value = server.apiKey || '';
    document.getElementById('serverReconnectDelay').value = server.reconnectDelay || 5;
    document.getElementById('serverTimeout').value = server.timeout || 300;
    document.getElementById('serverCapabilities').value = server.capabilities ? server.capabilities.join(', ') : '';
    document.getElementById('editingServerId').value = serverId;

    // Set modal title
    document.getElementById('mcpServerEditTitle').textContent = 'Edit MCP Server';

    modal.classList.add('show');
  }
  static saveServer(browser, serverId = null) {
    const serverData = {
      name: document.getElementById('serverName').value.trim(),
      description: document.getElementById('serverDescription').value.trim(),
      url: document.getElementById('serverUrl').value.trim(),
      category: document.getElementById('serverCategory').value,
      enabled: document.getElementById('serverEnabled').checked,
      autoConnect: document.getElementById('serverAutoConnect').checked,
      apiKey: document.getElementById('serverApiKey').value.trim() || null,
      reconnectDelay: parseInt(document.getElementById('serverReconnectDelay').value) || 5,
      timeout: parseInt(document.getElementById('serverTimeout').value) || 300,
      capabilities: document
        .getElementById('serverCapabilities')
        .value.trim()
        .split(',')
        .map(c => c.trim())
        .filter(c => c),
    };

    // Validate
    if (!serverData.name) {
      notify('Please enter a server name');
      return;
    }
    if (!serverData.url) {
      notify('Please enter a server URL');
      return;
    }

    const mcpManager = browser.chatManager?.mcpServerManager;
    if (!mcpManager) {
      notify('MCPServerManager not available');
      return;
    }

    try {
      if (serverId) {
        // Update existing server
        mcpManager.updateServer(serverId, serverData);
      } else {
        // Add new server
        mcpManager.addServer(serverData);
      }

      // Close modal
      document.getElementById('mcpServerEditModal').classList.remove('show');

      // Refresh server list
      browser.populateMCPServersList();
      browser.updateMCPConnectionStatus();

      const msg = serverId ? 'Server updated successfully' : 'Server added successfully';
      if (typeof browser.showNotification === 'function') browser.showNotification(msg, 'success');
      else browser.updateStatus(msg);
    } catch (error) {
      notify(`Error saving server: ${error.message}`);
    }
  }
  static toggleMCPServer(browser, serverId) {
    const mcpManager = browser.chatManager?.mcpServerManager;
    if (!mcpManager) return;

    const server = mcpManager.getServer(serverId);
    if (!server) return;

    try {
      mcpManager.updateServer(serverId, { enabled: !server.enabled });
      browser.populateMCPServersList();
      browser.updateMCPConnectionStatus();
      const msg = `Server ${server.enabled ? 'disabled' : 'enabled'}`;
      if (typeof browser.showNotification === 'function') browser.showNotification(msg, 'info');
      else browser.updateStatus(msg);
    } catch (error) {
      notify(`Error toggling server: ${error.message}`);
    }
  }
  static removeMCPServer(browser, serverId) {
    const mcpManager = browser.chatManager?.mcpServerManager;
    if (!mcpManager) return;

    const server = mcpManager.getServer(serverId);
    if (!server) return;

    if (confirm(`Are you sure you want to remove server "${server.name}"?`)) {
      try {
        mcpManager.removeServer(serverId);
        browser.populateMCPServersList();
        browser.updateMCPConnectionStatus();
        if (typeof browser.showNotification === 'function') browser.showNotification('Server removed successfully', 'success');
        else browser.updateStatus('Server removed successfully');
      } catch (error) {
        notify(`Error removing server: ${error.message}`);
      }
    }
  }
  static connectAllMCPServers(browser) {
    const mcpManager = browser.chatManager?.mcpServerManager;
    if (!mcpManager) return;

    mcpManager.connectAll();
    browser.updateStatus('Connecting to all servers...');

    // Update UI after a short delay
    setTimeout(() => {
      browser.populateMCPServersList();
      browser.updateMCPConnectionStatus();
    }, 1000);
  }
  static disconnectAllMCPServers(browser) {
    const mcpManager = browser.chatManager?.mcpServerManager;
    if (!mcpManager) return;

    mcpManager.disconnectAll();
    browser.updateStatus('Disconnecting from all servers...');

    // Update UI immediately
    browser.populateMCPServersList();
    browser.updateMCPConnectionStatus();
  }
  static testMCPServerConnection(browser, serverId) {
    const mcpManager = browser.chatManager?.mcpServerManager;
    if (!mcpManager) return;

    browser.updateStatus('Testing connection...');
    mcpManager
      .testConnection(serverId)
      .then(result => {
        const msg = result.success ? 'Connection test successful' : `Connection test failed: ${result.error}`;
        if (typeof browser.showNotification === 'function') {
          browser.showNotification(msg, result.success ? 'success' : 'error');
        } else {
          browser.updateStatus(msg);
        }
      })
      .catch(error => {
        const msg = `Connection test error: ${error.message}`;
        if (typeof browser.showNotification === 'function') {
          browser.showNotification(msg, 'error');
        } else {
          browser.updateStatus(msg);
        }
      });
  }
  static testMCPServerConnectionFromForm(browser) {
    const testStatus = document.getElementById('testConnectionStatus');

    // Get form data
    const serverConfig = {
      name: document.getElementById('serverName').value.trim(),
      url: document.getElementById('serverUrl').value.trim(),
      apiKey: document.getElementById('serverApiKey').value.trim(),
    };

    if (!serverConfig.url) {
      if (testStatus) testStatus.textContent = 'Please enter a server URL';
      return;
    }

    // Auto-detect transport type from URL scheme
    let transportType = 'websocket';
    if (serverConfig.url.startsWith('http://') || serverConfig.url.startsWith('https://')) {
      transportType = 'http';
    } else if (serverConfig.url.startsWith('ws://') || serverConfig.url.startsWith('wss://')) {
      transportType = 'websocket';
    }

    serverConfig.transportType = transportType;

    if (testStatus) {
      testStatus.textContent = `Testing ${transportType.toUpperCase()} connection...`;
      testStatus.className = 'test-status testing';
    }

    const mcpManager = browser.chatManager?.mcpServerManager;
    if (!mcpManager) {
      if (testStatus) {
        testStatus.textContent = 'MCPServerManager not available';
        testStatus.className = 'test-status error';
      }
      return;
    }

    mcpManager
      .testServerConnection(serverConfig)
      .then(result => {
        if (testStatus) {
          testStatus.textContent = `${transportType.toUpperCase()} connection successful!`;
          testStatus.className = 'test-status success';
        }
        const msg = `${transportType.toUpperCase()} connection test successful`;
        if (typeof browser.showNotification === 'function') browser.showNotification(msg, 'success');
        else browser.updateStatus(msg);
      })
      .catch(error => {
        if (testStatus) {
          testStatus.textContent = `${transportType.toUpperCase()} connection failed: ${error.message}`;
          testStatus.className = 'test-status error';
        }
        const msg = `${transportType.toUpperCase()} connection test failed: ${error.message}`;
        if (typeof browser.showNotification === 'function') browser.showNotification(msg, 'error');
        else browser.updateStatus(msg);
      });
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = McpSettingsPanel;
} else {
  window.McpSettingsPanel = McpSettingsPanel;
}

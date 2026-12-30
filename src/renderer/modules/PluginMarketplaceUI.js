/**
 * PluginMarketplaceUI - User interface for the plugin marketplace
 * Provides a comprehensive interface for browsing, installing, and managing plugins
 */
class PluginMarketplaceUI {
  constructor(marketplace) {
    this.marketplace = marketplace;
    this.isOpen = false;
    this.currentView = 'browse'; // browse, installed, updates, search
    this.searchQuery = '';
    this.selectedCategory = 'all';
    this.selectedPlugin = null;

    // UI state
    this.filters = {
      category: 'all',
      type: 'all',
      rating: 0,
      source: 'all',
    };

    // Initialize configuration and submission components
    this.initializeComponents();

    console.log('🎨 PluginMarketplaceUI initialized (using ModalDragManager for drag functionality)');
  }

  initializeComponents() {
    // Initialize configuration manager
    if (typeof PluginMarketplaceConfig !== 'undefined') {
      this.config = new PluginMarketplaceConfig(this.marketplace?.configManager);
    }

    // Initialize submission UI
    if (typeof PluginSubmissionUI !== 'undefined') {
      this.submissionUI = new PluginSubmissionUI(this.config, this.marketplace?.pluginManager);
    }
  }

  /**
   * Open the plugin marketplace window
   */
  async openMarketplace() {
    if (this.isOpen) {
      this.focusMarketplaceWindow();
      return;
    }

    try {
      console.log('🛒 Opening Plugin Marketplace...');
      this.createMarketplaceWindow();
      this.isOpen = true;

      // Check for plugin updates when marketplace is opened
      if (this.marketplace && this.marketplace.updateManager) {
        console.log('🔍 Checking for plugin updates...');
        await this.marketplace.updateManager.checkForUpdates();
      }
    } catch (error) {
      console.error('❌ Failed to open Plugin Marketplace:', error);
      alert('Failed to open Plugin Marketplace: ' + error.message);
    }
  }

  /**
   * Create the marketplace window UI
   */
  createMarketplaceWindow() {
    // Add draggable styles to head if not present
    this.addMarketplaceStyles();

    const marketplaceWindow = document.createElement('div');
    marketplaceWindow.id = 'plugin-marketplace-window';
    marketplaceWindow.className = 'marketplace-modal';
    marketplaceWindow.innerHTML = `
            <div class="modal-content draggable" id="marketplace-modal-content">
                <div class="modal-header draggable-handle" id="marketplace-header">
                    <div class="header-content">
                        <div class="header-left">
                            <span class="drag-indicator">⋮⋮</span>
                            <h2>🛒 Plugin Marketplace</h2>
                        </div>
                        <div class="header-controls">
                            <button onclick="pluginMarketplaceUI.showConfiguration()" 
                                    class="header-btn" title="Marketplace Configuration">⚙️</button>
                            <button onclick="pluginMarketplaceUI.showSubmissionDialog()" 
                                    class="header-btn" title="Submit Plugin">📤</button>
                            <button onclick="pluginMarketplaceUI.resetPosition()" 
                                    class="header-btn" title="Reset Position">🔄</button>
                            <button onclick="pluginMarketplaceUI.closeMarketplace()" 
                                    class="modal-close header-btn close-btn">×</button>
                        </div>
                    </div>
                </div>
                <div class="modal-body marketplace-body">
                    <div id="marketplace-content">
                        <div class="marketplace-controls">
                            <h3>Available Plugins</h3>
                            <div class="search-controls">
                                <input type="text" id="plugin-search" placeholder="Search plugins..." 
                                       class="search-input">
                                <button onclick="pluginMarketplaceUI.searchPlugins()" 
                                        class="control-btn primary">🔍 Search</button>
                                <button onclick="pluginMarketplaceUI.clearSearch()" 
                                        class="control-btn secondary" id="clear-search-btn" style="display: none;">✕ Clear</button>
                                <button onclick="pluginMarketplaceUI.refreshPlugins()" 
                                        class="control-btn secondary">🔄 Refresh</button>
                            </div>
                        </div>
                        <div id="plugin-list" class="plugin-list"></div>
                    </div>
                </div>
                <div class="marketplace-footer">
                    <span id="marketplace-status" class="status-text">Ready</span>
                    <div class="connection-info">
                        <span class="port-info">Port: ${this.config?.getSettings()?.defaultPort || 3001}</span>
                        <span id="connection-status" class="connection-status">🔴 Disconnected</span>
                    </div>
                </div>
            </div>
        `;

    document.body.appendChild(marketplaceWindow);

    // Setup draggable functionality using ModalDragManager
    this.setupDraggable();

    // Setup search input event listeners
    this.setupSearchInput();

    this.loadPluginList();
    this.checkConnectionStatus();
  }

  /**
   * Add marketplace-specific styles
   */
  addMarketplaceStyles() {
    if (document.getElementById('marketplace-draggable-styles')) return;

    const styles = document.createElement('style');
    styles.id = 'marketplace-draggable-styles';
    styles.textContent = `
            /* Marketplace Modal Styles */
            .marketplace-modal {
                position: fixed;
                top: 0;
                left: 0;
                width: 100%;
                height: 100%;
                background: rgba(0, 0, 0, 0.5);
                z-index: 10000;
                display: flex;
                align-items: center;
                justify-content: center;
            }

            /* Use standard modal-content class for consistency with ModalDragManager */
            #marketplace-modal-content {
                background: white;
                border-radius: 12px;
                box-shadow: 0 10px 40px rgba(0, 0, 0, 0.2);
                width: 1000px;
                height: 700px;
                max-width: 95vw;
                max-height: 95vh;
                display: flex;
                flex-direction: column;
            }

            #marketplace-modal-content.dragging {
                box-shadow: 0 15px 50px rgba(0, 0, 0, 0.3);
                z-index: 10001;
            }

            #marketplace-header {
                background: linear-gradient(135deg, #4CAF50, #45a049);
                color: white;
                border-radius: 12px 12px 0 0;
                padding: 0 !important;
                cursor: move;
                user-select: none;
                position: relative;
                border-bottom: none !important;
            }

            #marketplace-header:hover {
                background: linear-gradient(135deg, #45a049, #3d8b40);
            }

            .header-content {
                display: flex;
                justify-content: space-between;
                align-items: center;
                padding: 15px 20px;
                width: 100%;
            }

            .header-left {
                display: flex;
                align-items: center;
                gap: 12px;
            }

            #marketplace-header .drag-indicator {
                font-size: 14px;
                opacity: 0.7;
                transition: opacity 0.2s ease;
            }

            #marketplace-header:hover .drag-indicator {
                opacity: 1;
            }

            .header-left h2 {
                margin: 0;
                font-size: 18px;
                font-weight: 600;
                white-space: nowrap;
            }

            .header-controls {
                display: flex;
                gap: 8px;
                align-items: center;
                flex-shrink: 0;
            }

            .header-btn {
                background: rgba(255, 255, 255, 0.2);
                border: none;
                color: white;
                padding: 8px 12px;
                border-radius: 6px;
                cursor: pointer;
                font-size: 14px;
                transition: all 0.2s ease;
                display: flex;
                align-items: center;
                justify-content: center;
                min-width: 36px;
                height: 36px;
            }

            .header-btn:hover {
                background: rgba(255, 255, 255, 0.3);
                transform: translateY(-1px);
            }

            .header-btn.close-btn {
                background: rgba(244, 67, 54, 0.8);
                font-size: 18px;
                font-weight: bold;
            }

            .header-btn.close-btn:hover {
                background: rgba(244, 67, 54, 1);
            }

            .marketplace-body {
                padding: 20px;
                flex: 1;
                overflow-y: auto;
                min-height: 0;
            }

            .marketplace-controls {
                display: flex;
                justify-content: space-between;
                align-items: center;
                margin-bottom: 20px;
                padding-bottom: 15px;
                border-bottom: 2px solid #f0f0f0;
            }

            .marketplace-controls h3 {
                margin: 0;
                color: #333;
                font-size: 20px;
                font-weight: 600;
            }

            .search-controls {
                display: flex;
                gap: 10px;
                align-items: center;
            }

            .search-input {
                padding: 10px 15px;
                border: 2px solid #ddd;
                border-radius: 8px;
                font-size: 14px;
                width: 250px;
                transition: border-color 0.2s ease;
            }

            .search-input:focus {
                outline: none;
                border-color: #4CAF50;
                box-shadow: 0 0 0 3px rgba(76, 175, 80, 0.1);
            }

            .control-btn {
                padding: 10px 20px;
                border: none;
                border-radius: 8px;
                font-size: 14px;
                font-weight: 500;
                cursor: pointer;
                transition: all 0.2s ease;
                min-width: 80px;
            }

            .control-btn.primary {
                background: #4CAF50;
                color: white;
            }

            .control-btn.primary:hover {
                background: #45a049;
                transform: translateY(-1px);
            }

            .control-btn.secondary {
                background: #2196F3;
                color: white;
            }

            .control-btn.secondary:hover {
                background: #1976D2;
                transform: translateY(-1px);
            }

            .plugin-list {
                max-height: calc(100% - 80px);
                overflow-y: auto;
            }

            .marketplace-footer {
                background: #f8f9fa;
                padding: 15px 20px;
                border-top: 1px solid #ddd;
                border-radius: 0 0 12px 12px;
                display: flex;
                justify-content: space-between;
                align-items: center;
                flex-shrink: 0;
            }

            .status-text {
                font-weight: 500;
                color: #333;
            }

            /* Pulse animation for update badge */
            @keyframes pulse {
                0%, 100% {
                    opacity: 1;
                    transform: scale(1);
                }
                50% {
                    opacity: 0.8;
                    transform: scale(1.05);
                }
            }

            .connection-info {
                display: flex;
                gap: 15px;
                align-items: center;
                font-size: 13px;
            }

            .port-info {
                color: #666;
            }

            .connection-status {
                font-weight: 500;
            }

            /* Scrollbar styling */
            .marketplace-body::-webkit-scrollbar,
            .plugin-list::-webkit-scrollbar {
                width: 8px;
            }

            .marketplace-body::-webkit-scrollbar-track,
            .plugin-list::-webkit-scrollbar-track {
                background: #f1f1f1;
                border-radius: 4px;
            }

            .marketplace-body::-webkit-scrollbar-thumb,
            .plugin-list::-webkit-scrollbar-thumb {
                background: #c1c1c1;
                border-radius: 4px;
            }

            .marketplace-body::-webkit-scrollbar-thumb:hover,
            .plugin-list::-webkit-scrollbar-thumb:hover {
                background: #a8a8a8;
            }
        `;

    document.head.appendChild(styles);
  }

  /**
   * Setup draggable functionality for the marketplace window using ModalDragManager
   */
  setupDraggable() {
    // Use the global ModalDragManager if available
    if (window.modalDragManager) {
      // Set the data-modal-content attribute on the header for ModalDragManager
      const header = document.getElementById('marketplace-header');
      if (header) {
        header.setAttribute('data-modal-content', '#plugin-marketplace-window');
      }

      // Make the marketplace draggable
      window.modalDragManager.makeDraggable('#plugin-marketplace-window');
      console.log('✅ Plugin Marketplace made draggable using ModalDragManager');
    } else {
      console.warn('⚠️ ModalDragManager not available, marketplace will not be draggable');
    }
  }

  /**
   * Setup search input event listeners for Enter key and real-time feedback
   */
  setupSearchInput() {
    const searchInput = document.getElementById('plugin-search');
    if (!searchInput) return;

    // Handle Enter key press
    searchInput.addEventListener('keypress', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.searchPlugins();
      }
    });

    // Optional: Real-time search as user types (debounced)
    let searchTimeout;
    searchInput.addEventListener('input', e => {
      clearTimeout(searchTimeout);
      const value = e.target.value.trim();

      // Show/hide clear button based on input
      const clearBtn = document.getElementById('clear-search-btn');
      if (clearBtn) {
        clearBtn.style.display = value ? 'inline-block' : 'none';
      }

      // Debounced search (optional - can be removed if too aggressive)
      // searchTimeout = setTimeout(() => {
      //     if (value !== this.searchQuery) {
      //         this.searchPlugins();
      //     }
      // }, 500);
    });

    console.log('✅ Search input event listeners attached');
  }

  /**
   * Reset marketplace window position to center
   */
  resetPosition() {
    if (window.modalDragManager) {
      window.modalDragManager.resetPosition('#plugin-marketplace-window');
      console.log('🔄 Plugin Marketplace position reset to center');
    }
  }

  async loadPluginList() {
    const pluginList = document.getElementById('plugin-list');
    const status = document.getElementById('marketplace-status');
    if (!pluginList || !status) return;
    const request = (this.listRequest = (this.listRequest || 0) + 1);
    status.textContent = 'Loading plugin catalog…';
    try {
      const plugins = await this.marketplace.searchPlugins(this.searchQuery || '', this.filters);
      if (request !== this.listRequest) return;
      pluginList.replaceChildren();
      for (const plugin of plugins) pluginList.append(this.createMarketplaceCard(plugin));
      status.textContent = plugins.length ? `${plugins.length} catalog records` : 'No matching catalog records';
    } catch (error) {
      if (request !== this.listRequest) return;
      pluginList.textContent = 'Unable to load plugin catalog';
      status.textContent = `Catalog error: ${error.message}`;
    }
  }

  createMarketplaceCard(plugin) {
    const card = document.createElement('article');
    const source = typeof plugin.source === 'string' ? plugin.source : plugin.source?.id;
    const info = this.getPluginInstallInfo(plugin.id, plugin.version, source);
    card.className = 'plugin-center-market-card';
    card.dataset.pluginId = plugin.id;
    card.dataset.pluginStatus = info.status;
    const heading = document.createElement('h4');
    heading.textContent = `${plugin.name || plugin.id} v${plugin.version || 'Unknown'}`;
    const status = document.createElement('p');
    status.className = 'plugin-center-market-status';
    status.textContent = `${info.label} · ${info.receiptLabel}${info.version ? ` · Local v${info.version}` : ''}`;
    const sourceLabel = document.createElement('p');
    sourceLabel.textContent = `Catalog source: ${source || 'Unknown'}${info.source ? ` · Local source: ${info.source}` : ''}`;
    const description = document.createElement('p');
    description.textContent = plugin.description || '';
    sourceLabel.textContent += plugin.publisherId ? ' · Publisher (verified by marketplace): ' + plugin.publisherId : ' · Publisher unverified';
    const actions = document.createElement('div');
    actions.className = 'plugin-center-market-actions';
    const add = (text, handler) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn btn-secondary';
      button.textContent = text;
      button.disabled = this.activeOperations?.has(plugin.id) || false;
      button.addEventListener('click', handler);
      actions.append(button);
    };
    if (plugin.downloadAvailable === false)
      {status.textContent += ' · ' + (plugin.unavailableReason || 'No verified archive');}
    else if (info.needsUpdate) add(`Update to v${plugin.version}`, () => this.updatePlugin(plugin.id, plugin));
    else if (!info.hasLocalRecord && source) add('Install package', () => this.installPlugin(plugin.id, plugin));
    add('Details', () => this.showPluginDetailsModal(plugin));
    card.append(heading, status, sourceLabel, description, actions);
    return card;
  }

  async checkConnectionStatus() {
    const statusElement = document.getElementById('connection-status');
    if (!statusElement || !this.config) return;

    try {
      const sources = this.config.getEnabledSources();
      let connected = false;

      for (const source of sources) {
        const result = await this.config.testSource(source);
        if (result.success) {
          connected = true;
          break;
        }
      }

      statusElement.textContent = connected ? '🟢 Connected' : '🔴 Disconnected';
      statusElement.style.color = connected ? '#4CAF50' : '#f44336';
    } catch (error) {
      statusElement.textContent = '🔴 Error';
      statusElement.style.color = '#f44336';
    }
  }

  /**
   * Get plugin installation information
   * @param {string} pluginId - Plugin identifier
   * @param {string} marketVersion - Marketplace version for comparison (optional)
   * @returns {Object} Installation info {isInstalled, version, needsUpdate}
   */
  getPluginInstallInfo(pluginId, marketVersion = null, catalogSource = null) {
    const manager = this.marketplace?.pluginManager;
    const receipt = this.marketplace?.installedPlugins?.get(pluginId);
    const registered = !!manager?.getPlugin?.(pluginId);
    const reported = manager?.getPluginStatus?.(pluginId);
    let status = reported || (registered ? 'unverified' : receipt ? 'missing' : 'catalog-only');
    if (!registered && !receipt) status = 'catalog-only';
    if (['verification-failed', 'persistence-failed'].includes(receipt?.verificationStatus) && status !== 'missing') {
      status = 'blocked';
    }
    const labels = {
      ready: 'Ready',
      disabled: 'Disabled',
      'metadata-only': 'Metadata only',
      missing: 'Missing / not registered',
      blocked: 'Blocked',
      unverified: 'Unverified',
      'catalog-only': 'Catalog only',
    };
    const source = typeof receipt?.source === 'string' ? receipt.source : receipt?.source?.id;
    const isInstalled =
      receipt?.verificationStatus === 'verified' &&
      /^[a-f0-9]{64}$/i.test(receipt.packageSha256 || '') &&
      /^[a-f0-9]{64}$/i.test(receipt.installedSha256 || '');
    const version = receipt?.version || manager?.getPlugin?.(pluginId)?.version || null;
    const needsUpdate =
      !receipt?.pinned &&
      isInstalled &&
      registered &&
      status !== 'blocked' &&
      status !== 'missing' &&
      !!source &&
      source !== 'manual' &&
      source === catalogSource &&
      this.compareVersions(version, marketVersion);
    return {
      status,
      label: labels[status] || 'Unverified',
      receipt,
      version,
      source,
      isInstalled,
      needsUpdate,
      hasLocalRecord: registered || !!receipt,
      receiptLabel: isInstalled
        ? 'Package receipt recorded'
        : receipt
          ? 'Package receipt unverified'
          : 'No package receipt',
    };
  }

  /**
   * Compare versions to check if update is needed
   * @param {string} installedVersion - Currently installed version
   * @param {string} marketVersion - Available marketplace version
   * @returns {boolean} True if marketplace version is newer
   */
  compareVersions(installedVersion, marketVersion) {
    if (!installedVersion || !marketVersion) return false;

    return this.marketplace.compareVersions(marketVersion, installedVersion) > 0;
  }

  /**
   * Update an installed plugin to the latest version
   */
  reviewDependencies(plan) {
    return (
      plan.length <= 1 ||
      window.confirm(
        'Review exact packages and declared permissions (none granted):\n' +
          plan.map(item => item.id + '@' + item.version + ' ' + JSON.stringify(item.permissions)).join('\n')
      )
    );
  }

  async updatePlugin(pluginId, selected) {
    this.activeOperations ||= new Set();
    if (this.activeOperations.has(pluginId)) return;
    const catalogSource = selected?.source?.id || selected?.source;
    const info = this.getPluginInstallInfo(pluginId, selected?.version, catalogSource);
    if (
      !info.needsUpdate ||
      !window.confirm(
        `Update ${pluginId} from v${info.version} to v${selected.version} using ${catalogSource}?\nDeclared access before: ${JSON.stringify(info.receipt?.manifest?.permissions || [])}\nDeclared access after: ${JSON.stringify(selected.permissions || [])}\nDependencies: ${JSON.stringify(selected.dependencies || [])}\nNo code execution or access granted.`
      )
    ) {
      return;
    }
    this.activeOperations.add(pluginId);
    const status = document.getElementById('marketplace-status');
    try {
      if (status) status.textContent = `Updating ${pluginId}…`;
      const result = await this.marketplace.updateManager.updatePlugin(pluginId, {
        automatic: false,
        reviewed: selected,
        reviewPlan: this.reviewDependencies,
      });
      if (!result?.success) throw new Error(result?.error || 'Update failed');
      const current = this.getPluginInstallInfo(pluginId);
      if (
        !current.isInstalled ||
        current.status === 'missing' ||
        (result.toVersion && current.version !== result.toVersion)
      ) {
        throw new Error('Verified update receipt unavailable');
      }
      if (status) {
        status.textContent =
          result.action === 'already-updated'
            ? `${pluginId}: already up to date`
            : `${pluginId}: package updated to v${current.version}; runtime status ${current.label}`;
      }
    } catch (error) {
      if (status) status.textContent = `Update failed: ${error.message}`;
    } finally {
      this.activeOperations.delete(pluginId);
      // Refresh the buttons without overwriting the outcome.
      const outcome = status?.textContent;
      await this.loadPluginList();
      if (status && outcome) status.textContent = outcome;
    }
  }

  formatFileSize(bytes) {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  }

  /**
   * Execute search based on search input
   */
  async searchPlugins() {
    const searchInput = document.getElementById('plugin-search');
    if (searchInput) {
      const newQuery = searchInput.value.trim();

      // Only reload if query actually changed
      if (newQuery !== this.searchQuery) {
        this.searchQuery = newQuery;
        console.log(`🔍 Searching for: "${this.searchQuery || '(all plugins)'}"`);

        // Show/hide clear button
        const clearBtn = document.getElementById('clear-search-btn');
        if (clearBtn) {
          clearBtn.style.display = this.searchQuery ? 'inline-block' : 'none';
        }

        await this.loadPluginList();
      } else {
        console.log('🔍 Search query unchanged, skipping reload');
      }
    }
  }

  /**
   * Clear search and show all plugins
   */
  async clearSearch() {
    console.log('✖️ Clearing search query');

    const searchInput = document.getElementById('plugin-search');
    if (searchInput) {
      searchInput.value = '';
    }

    this.searchQuery = '';

    // Hide clear button
    const clearBtn = document.getElementById('clear-search-btn');
    if (clearBtn) {
      clearBtn.style.display = 'none';
    }

    await this.loadPluginList();
  }

  /**
   * Refresh plugin list (clears cache and reloads)
   */
  async refreshPlugins() {
    console.log('🔄 Refreshing plugin list (clearing cache)...');

    // Clear search cache in marketplace
    if (this.marketplace && this.marketplace.searchCache) {
      this.marketplace.searchCache.clear();
      console.log('✅ Search cache cleared');
    }

    // Reload the current view (with or without search query)
    await this.loadPluginList();
    await this.checkConnectionStatus();

    console.log('✅ Plugin list refreshed');
  }

  async installPlugin(pluginId, selected) {
    this.activeOperations ||= new Set();
    if (this.activeOperations.has(pluginId)) return;
    const source = selected?.source?.id || selected?.source;
    if (!source || selected?.id !== pluginId || this.getPluginInstallInfo(pluginId).hasLocalRecord) return;
    if (
      !window.confirm(
        `Install package ${pluginId} v${selected.version} from ${source}? Declared permissions: ${JSON.stringify(selected.permissions || [])}. No permissions granted. Downloaded plugin code is not executed.`
      )
    ) {
      return;
    }
    this.activeOperations.add(pluginId);
    const status = document.getElementById('marketplace-status');
    try {
      if (status) status.textContent = `Installing ${pluginId}…`;
      const result = await this.marketplace.installPlugin(pluginId, {
        plugin: selected,
        requireDisk: true,
        ...(selected.dependencies?.length ? { reviewPlan: this.reviewDependencies } : {}),
      });
      if (!result?.success) throw new Error(result?.error || 'Installation failed');
      const current = this.getPluginInstallInfo(pluginId);
      if (
        !current.isInstalled ||
        current.status === 'missing' ||
        current.version !== selected.version ||
        current.source !== source
      ) {
        throw new Error('Verified installation receipt unavailable');
      }
      if (status) status.textContent = `${pluginId}: package installed; runtime status ${current.label}`;
    } catch (error) {
      if (status) status.textContent = `Installation failed: ${error.message}`;
    } finally {
      this.activeOperations.delete(pluginId);
      const outcome = status?.textContent;
      await this.loadPluginList();
      if (status && outcome) status.textContent = outcome;
    }
  }

  async viewPluginDetails(pluginId) {
    try {
      console.log(`📋 Fetching details for plugin: ${pluginId}`);

      let pluginData = null;
      let source = 'unknown';

      // PRIORITY 1: Check plugin manager registry FIRST (for installed plugins)
      // This is the most reliable source for installed plugins
      if (this.marketplace && this.marketplace.pluginManager) {
        const registry = this.marketplace.pluginManager.pluginRegistry;
        console.log('🔍 Checking plugin manager registry...', {
          hasRegistry: !!registry,
          hasVisualization: !!registry?.visualization,
          hasFunction: !!registry?.function,
          vizSize: registry?.visualization?.size || 0,
          funcSize: registry?.function?.size || 0,
        });

        if (registry) {
          const vizPlugin = registry.visualization?.get(pluginId);
          const funcPlugin = registry.function?.get(pluginId);
          pluginData = vizPlugin || funcPlugin;

          if (pluginData) {
            source = 'plugin-manager-registry';
            console.log(`✅ Found plugin in ${vizPlugin ? 'visualization' : 'function'} registry:`, {
              id: pluginData.id,
              name: pluginData.name,
              version: pluginData.version,
              hasExecutor: !!pluginData.executor,
              hasCommands: !!pluginData.contributes?.commands,
            });
          }
        }
      }

      // PRIORITY 2: Check installed plugins map (marketplace's installed registry)
      if (!pluginData && this.marketplace && this.marketplace.installedPlugins) {
        console.log('🔍 Checking marketplace installed plugins...', {
          hasInstalledPlugins: !!this.marketplace.installedPlugins,
          installedCount: this.marketplace.installedPlugins?.size || 0,
          installedIds: this.marketplace.installedPlugins ? Array.from(this.marketplace.installedPlugins.keys()) : [],
        });

        if (this.marketplace.installedPlugins.has(pluginId)) {
          const installed = this.marketplace.installedPlugins.get(pluginId);
          pluginData = installed.manifest || installed;
          source = 'marketplace-installed';
          console.log('✅ Found plugin in marketplace installed registry:', pluginData);
        }
      }

      // PRIORITY 3: Search marketplace API (for available but not installed plugins)
      if (!pluginData && this.marketplace) {
        console.log('🔍 Searching marketplace API...');
        try {
          const searchResults = await this.marketplace.searchPlugins(pluginId);
          console.log('📡 Marketplace search results:', {
            resultCount: searchResults?.length || 0,
            results: searchResults,
          });

          if (searchResults && searchResults.length > 0) {
            pluginData = searchResults.find(p => p.id === pluginId);
            if (pluginData) {
              source = 'marketplace-api';
              console.log('✅ Found plugin via marketplace API:', pluginData);
            }
          }
        } catch (searchError) {
          console.warn('⚠️ Marketplace API search failed:', searchError);
        }
      }

      // Final check: If still not found, log comprehensive debug info
      if (!pluginData) {
        console.error(`❌ Plugin ${pluginId} not found in any source`);
        console.error('🔍 Debug info:', {
          hasMarketplace: !!this.marketplace,
          hasPluginManager: !!this.marketplace?.pluginManager,
          hasRegistry: !!this.marketplace?.pluginManager?.pluginRegistry,
          vizPlugins: this.marketplace?.pluginManager?.pluginRegistry?.visualization
            ? Array.from(this.marketplace.pluginManager.pluginRegistry.visualization.keys())
            : [],
          funcPlugins: this.marketplace?.pluginManager?.pluginRegistry?.function
            ? Array.from(this.marketplace.pluginManager.pluginRegistry.function.keys())
            : [],
          installedPlugins: this.marketplace?.installedPlugins
            ? Array.from(this.marketplace.installedPlugins.keys())
            : [],
        });

        alert(`❌ Plugin "${pluginId}" not found

The plugin may not be properly registered. Debug info has been logged to console.

Try:
1. Refresh the plugin list
2. Restart the application
3. Check if the marketplace server is running`);
        return;
      }

      console.log(`✅ Plugin data loaded from: ${source}`);

      // Show details modal
      this.showPluginDetailsModal(pluginData);
    } catch (error) {
      console.error('❌ Failed to fetch plugin details:', error);
      console.error('❌ Error stack:', error.stack);
      alert(
        `Failed to load plugin details: ${error.message}\n\nPlease check the console for detailed error information.`
      );
    }
  }

  showPluginDetailsModal(plugin) {
    document.getElementById('plugin-details-modal')?.remove();
    const detailsModal = document.createElement('div');
    detailsModal.id = 'plugin-details-modal';
    detailsModal.className = 'details-modal-backdrop';
    const content = document.createElement('div');
    content.className = 'details-modal-content';
    content.setAttribute('role', 'dialog');
    content.setAttribute('aria-modal', 'true');
    const header = document.createElement('div');
    header.className = 'details-header';
    const title = document.createElement('h2');
    title.textContent = plugin.name || plugin.id;
    const close = document.createElement('button');
    close.className = 'details-close-btn';
    close.textContent = '×';
    close.setAttribute('aria-label', 'Close');
    close.addEventListener('click', () => detailsModal.remove());
    header.append(title, close);
    const body = document.createElement('div');
    body.className = 'details-body';
    const info = this.getPluginInstallInfo(plugin.id);
    const description = document.createElement('p');
    description.textContent = plugin.description || '';
    const evidence = document.createElement('dl');
    const add = (label, value) => {
      const dt = document.createElement('dt');
      dt.textContent = label;
      const dd = document.createElement('dd');
      dd.textContent = String(value ?? 'Not recorded');
      evidence.append(dt, dd);
    };
    add('Plugin ID', plugin.id);
    add('Catalog version', plugin.version);
    add('Catalog source', plugin.source?.id || plugin.source);
    add('Local version', info.version);
    add('Local source', info.source);
    add('Runtime status', info.label);
    add('Installation evidence', info.receiptLabel);
    add('Last verification outcome', info.receipt?.verificationStatus);
    add('Package SHA-256 (stored)', info.receipt?.packageSha256);
    add('Installed SHA-256 (stored)', info.receipt?.installedSha256);
    const note = document.createElement('p');
    note.textContent = 'Catalog entries and stored receipts do not prove execution readiness or a fresh disk audit.';
    body.append(description, evidence, note);
    content.append(header, body);
    detailsModal.append(content);
    detailsModal.addEventListener('click', event => {
      if (event.target === detailsModal) detailsModal.remove();
    });
    this.addDetailsModalStyles();
    document.body.append(detailsModal);
    close.focus();
  }

  extractCommandsInfo(plugin) {
    const commands = [];

    // Extract from contributes.commands
    if (plugin.contributes && plugin.contributes.commands) {
      commands.push(...plugin.contributes.commands);
    }

    // Extract from _commandHandlers if available (runtime data)
    if (plugin._commandHandlers && plugin._commandHandlers.size > 0) {
      for (const [commandId] of plugin._commandHandlers) {
        // Check if already in commands array
        if (!commands.find(cmd => cmd.command === commandId)) {
          commands.push({
            command: commandId,
            title: commandId.split('.').pop(),
            description: 'Runtime registered command',
          });
        }
      }
    }

    return commands;
  }

  addDetailsModalStyles() {
    if (document.getElementById('plugin-details-modal-styles')) return;

    const styles = document.createElement('style');
    styles.id = 'plugin-details-modal-styles';
    styles.textContent = `
            .details-modal-backdrop {
                position: fixed;
                top: 0;
                left: 0;
                width: 100%;
                height: 100%;
                background: rgba(0, 0, 0, 0.6);
                z-index: 10001;
                display: flex;
                align-items: center;
                justify-content: center;
                animation: fadeIn 0.2s ease;
            }
            
            @keyframes fadeIn {
                from { opacity: 0; }
                to { opacity: 1; }
            }
            
            .details-modal-content {
                background: white;
                border-radius: 12px;
                box-shadow: 0 20px 60px rgba(0, 0, 0, 0.3);
                width: 800px;
                max-width: 90vw;
                max-height: 90vh;
                display: flex;
                flex-direction: column;
                animation: slideUp 0.3s ease;
            }
            
            @keyframes slideUp {
                from { transform: translateY(20px); opacity: 0; }
                to { transform: translateY(0); opacity: 1; }
            }
            
            .details-header {
                background: linear-gradient(135deg, #2196F3, #1976D2);
                color: white;
                padding: 20px 25px;
                border-radius: 12px 12px 0 0;
                display: flex;
                justify-content: space-between;
                align-items: center;
            }
            
            .details-header h2 {
                margin: 0;
                font-size: 22px;
                font-weight: 600;
            }
            
            .details-close-btn {
                background: rgba(255, 255, 255, 0.2);
                border: none;
                color: white;
                font-size: 28px;
                width: 40px;
                height: 40px;
                border-radius: 50%;
                cursor: pointer;
                display: flex;
                align-items: center;
                justify-content: center;
                transition: all 0.2s ease;
                line-height: 1;
            }
            
            .details-close-btn:hover {
                background: rgba(255, 255, 255, 0.3);
                transform: scale(1.1);
            }
            
            .details-body {
                padding: 25px;
                overflow-y: auto;
                flex: 1;
                min-height: 0;
            }
            
            .details-section {
                margin-bottom: 25px;
                padding-bottom: 20px;
                border-bottom: 1px solid #e0e0e0;
            }
            
            .details-section:last-child {
                border-bottom: none;
                margin-bottom: 0;
            }
            
            .details-section h3 {
                margin: 0 0 15px 0;
                font-size: 16px;
                font-weight: 600;
                color: #333;
            }
            
            .info-grid {
                display: grid;
                grid-template-columns: 1fr 1fr;
                gap: 12px;
            }
            
            .info-item {
                display: flex;
                align-items: baseline;
                gap: 8px;
            }
            
            .info-label {
                font-weight: 600;
                color: #666;
                min-width: 80px;
            }
            
            .info-value {
                color: #333;
            }
            
            .info-link {
                color: #2196F3;
                text-decoration: none;
                word-break: break-all;
            }
            
            .info-link:hover {
                text-decoration: underline;
            }
            
            .badge {
                display: inline-block;
                padding: 4px 12px;
                border-radius: 12px;
                font-size: 12px;
                font-weight: 500;
            }
            
            .category-badge {
                background: #e3f2fd;
                color: #1976d2;
            }
            
            .type-badge {
                background: #f3e5f5;
                color: #7b1fa2;
            }
            
            .description-text {
                margin: 0;
                color: #555;
                line-height: 1.6;
            }
            
            .commands-list {
                display: flex;
                flex-direction: column;
                gap: 12px;
            }
            
            .command-item {
                background: #f8f9fa;
                border: 1px solid #e0e0e0;
                border-radius: 6px;
                padding: 12px;
            }
            
            .command-header {
                display: flex;
                align-items: center;
                gap: 10px;
                margin-bottom: 6px;
            }
            
            .command-id {
                background: #263238;
                color: #4CAF50;
                padding: 4px 8px;
                border-radius: 4px;
                font-size: 13px;
                font-family: 'Monaco', 'Menlo', monospace;
            }
            
            .command-title {
                color: #666;
                font-size: 14px;
                font-weight: 500;
            }
            
            .command-description {
                margin: 0;
                color: #777;
                font-size: 13px;
                line-height: 1.5;
            }
            
            .tags-container {
                display: flex;
                flex-wrap: wrap;
                gap: 8px;
            }
            
            .tag {
                display: inline-block;
                padding: 6px 12px;
                border-radius: 14px;
                font-size: 12px;
                font-weight: 500;
            }
            
            .datatype-tag {
                background: #e8f5e9;
                color: #2e7d32;
            }
            
            .keyword-tag {
                background: #fff3e0;
                color: #ef6c00;
            }
            
            .general-tag {
                background: #e3f2fd;
                color: #1976d2;
            }
            
            .dependencies-list {
                margin: 0;
                padding-left: 20px;
            }
            
            .dependencies-list li {
                margin-bottom: 8px;
                color: #555;
            }
            
            .dependencies-list code {
                background: #f5f5f5;
                padding: 2px 6px;
                border-radius: 3px;
                font-size: 13px;
            }
            
            .details-footer {
                background: #f8f9fa;
                padding: 15px 25px;
                border-top: 1px solid #e0e0e0;
                border-radius: 0 0 12px 12px;
                display: flex;
                justify-content: flex-end;
                gap: 10px;
            }
            
            .details-btn {
                padding: 10px 24px;
                border: none;
                border-radius: 6px;
                font-size: 14px;
                font-weight: 500;
                cursor: pointer;
                transition: all 0.2s ease;
            }
            
            .btn-secondary {
                background: #6c757d;
                color: white;
            }
            
            .btn-secondary:hover {
                background: #5a6268;
                transform: translateY(-1px);
            }
            
            /* Scrollbar styling */
            .details-body::-webkit-scrollbar {
                width: 8px;
            }
            
            .details-body::-webkit-scrollbar-track {
                background: #f1f1f1;
                border-radius: 4px;
            }
            
            .details-body::-webkit-scrollbar-thumb {
                background: #c1c1c1;
                border-radius: 4px;
            }
            
            .details-body::-webkit-scrollbar-thumb:hover {
                background: #a8a8a8;
            }
        `;

    document.head.appendChild(styles);
  }

  showConfiguration() {
    if (this.config) {
      this.config.showConfiguration();
    } else {
      alert('Configuration not available. Please ensure PluginMarketplaceConfig is loaded.');
    }
  }

  showSubmissionDialog() {
    if (this.submissionUI) {
      this.submissionUI.showSubmissionDialog();
    } else {
      alert('Submission feature not available. Please ensure PluginSubmissionUI is loaded.');
    }
  }

  /**
   * Close marketplace
   */
  closeMarketplace() {
    const window = document.getElementById('plugin-marketplace-window');
    if (window) {
      window.remove();
    }
    this.isOpen = false;
    console.log('🛒 Plugin Marketplace closed');
  }

  /**
   * Focus marketplace window if already open
   */
  focusMarketplaceWindow() {
    const window = document.getElementById('plugin-marketplace-window');
    if (window) {
      window.style.zIndex = '10000';
      // Add a subtle animation to indicate focus
      const content = window.querySelector('.marketplace-content');
      if (content) {
        content.style.animation = 'marketplace-focus 0.3s ease';
        setTimeout(() => {
          content.style.animation = '';
        }, 300);
      }
    }
  }
}

if (typeof window !== 'undefined') {
  window.PluginMarketplaceUI = PluginMarketplaceUI;
}

if (typeof module !== 'undefined' && module.exports) module.exports = PluginMarketplaceUI;

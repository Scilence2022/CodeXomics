/**
 * PluginManagerV2 - Modern plugin system core for GenomeExplorer
 *
 * Enhanced with VS Code-inspired extension architecture:
 * - Extension Context for lifecycle management
 * - Contribution Registry for extension points
 * - Command Registry for unified command handling
 * - Activation Events for lazy loading
 * - Disposable pattern for resource cleanup
 * - Production-ready path resolution for packaged apps
 *
 * @see core/ExtensionService.js for the new architecture
 * @see PluginPathResolver.js for path resolution
 */
console.log('🔧 [DEBUG] PluginManagerV2.js file loaded at:', new Date().toISOString());

class PluginManagerV2 {
  constructor(app, configManager = null, options = {}) {
    console.log('🔧 [DEBUG] PluginManagerV2 constructor called');
    this.app = app;
    this.configManager = configManager;
    this.options = {
      enableResourceManagement: true,
      enableCaching: true,
      enableMarketplace: true,
      enableSecurityValidation: false, // Optional static package checks; downloaded code execution stays blocked
      enableDependencyResolution: true,
      enableAutoUpdates: true,
      enableNewArchitecture: true, // Enable VS Code-inspired architecture
      maxConcurrentExecutions: 5,
      defaultPermissions: {
        'genome.read': true,
        'annotations.read': true,
        'features.read': true,
        'tracks.read': true,
      },
      ...options,
    };

    // Core components
    this.api = null;
    this.resourceManager = null;
    this.marketplace = null;
    this.promptProvider = null;
    this.eventBus = new EventTarget();

    // Path resolver for production-ready plugin loading
    this.pathResolver = null;

    // New architecture components (VS Code-inspired)
    this.extensionService = null;
    this.contributionRegistry = null;
    this.commandRegistry = null;
    this.activationService = null;
    this.pluginBridge = null;

    // Plugin registries - separated by type for better organization
    this.pluginRegistry = {
      function: new Map(),
      visualization: new Map(),
      utility: new Map(),
    };

    // Plugin metadata and state
    this.pluginMetadata = new Map();
    this.pluginExecutors = new Map();
    this.pendingPluginIds = new Set();

    // Extension contexts for each plugin (new architecture)
    this.extensionContexts = new Map();

    // System state
    this.isInitialized = false;
    this.initializationPromise = null;

    // Performance monitoring
    this.metrics = {
      totalExecutions: 0,
      successfulExecutions: 0,
      failedExecutions: 0,
      averageExecutionTime: 0,
      pluginUsageStats: new Map(),
    };

    console.log('PluginManagerV2 initializing...');
    // Constructor-started initialization is observed even before a caller awaits it.
    this.initialize().catch(() => {});
  }

  /**
   * Initialize the plugin system
   */
  async initialize() {
    if (this.initializationPromise) {
      return this.initializationPromise;
    }

    let timer;
    const work = this._performInitialization();
    this.initializationPromise = Promise.race([
      work,
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          this.initializationAborted = true;
          reject(new Error('Plugin manager initialization timed out'));
        }, 30000);
      }),
    ]).finally(() => clearTimeout(timer));
    return this.initializationPromise;
  }

  /**
   * Wait for plugin system initialization to complete
   * @returns {Promise<void>}
   */
  async waitForInitialization() {
    if (this.isInitialized) {
      return;
    }
    if (this.initializationPromise) {
      await this.initializationPromise;
    }
  }

  async _performInitialization() {
    try {
      console.log('🔧 Initializing PluginManagerV2 components...');

      // 0. Initialize Path Resolver for production-ready plugin loading
      if (typeof window !== 'undefined' && window.pluginPathResolver) {
        this.pathResolver = window.pluginPathResolver;
        await this.pathResolver.initialize();
        console.log('✅ PluginPathResolver initialized');
        console.log('  Built-in plugins path:', this.pathResolver.getBuiltinPluginsPath());
        console.log('  User plugins path:', this.pathResolver.getUserPluginsPath());
      } else if (typeof window !== 'undefined' && window.PluginPathResolver) {
        // Fallback: Create instance if class exists but singleton doesn't
        console.log('⚠️  window.pluginPathResolver not found, creating new instance');
        this.pathResolver = new window.PluginPathResolver();
        await this.pathResolver.initialize();
        window.pluginPathResolver = this.pathResolver;
        console.log('✅ PluginPathResolver instance created and initialized');
        console.log('  Built-in plugins path:', this.pathResolver.getBuiltinPluginsPath());
        console.log('  User plugins path:', this.pathResolver.getUserPluginsPath());
      } else {
        console.warn('⚠️  PluginPathResolver not available, using fallback paths');
        console.warn('  This may cause issues in production environments');
        console.warn('  Ensure PluginPathResolver.js is loaded before PluginManagerV2.js');
      }

      // 1. Initialize PluginAPI with permissions
      this.api = new PluginAPI(this.app, this.options.defaultPermissions);
      console.log('✅ PluginAPI initialized');

      // 2. Initialize Resource Manager if enabled
      if (this.options.enableResourceManagement) {
        this.resourceManager = new PluginResourceManager({
          maxConcurrentExecutions: this.options.maxConcurrentExecutions,
        });
        console.log('✅ PluginResourceManager initialized');
      }

      // 3. Initialize new architecture components if enabled
      if (this.options.enableNewArchitecture) {
        await this._initializeNewArchitecture();
      }

      // 4. Initialize Plugin Prompt Provider
      const { default: PluginPromptProvider } = await import('./PluginPromptProvider.js');
      this.promptProvider = new PluginPromptProvider();
      console.log('✅ PluginPromptProvider initialized');

      // 5. Initialize Plugin Marketplace
      if (this.options.enableMarketplace !== false) {
        const MarketplaceClass =
          typeof PluginMarketplace !== 'undefined'
            ? PluginMarketplace
            : typeof window !== 'undefined'
              ? window.PluginMarketplace
              : undefined;

        if (MarketplaceClass) {
          this.marketplace = new MarketplaceClass(this, this.configManager, {
            enableSecurityValidation: this.options.enableSecurityValidation,
            enableDependencyResolution: this.options.enableDependencyResolution,
            enableAutoUpdates: this.options.enableAutoUpdates,
          });
          // Wait for marketplace async initialization to complete
          // This ensures installed plugins are restored before system-initialized event
          await this.marketplace.waitForInitialization();
          console.log('✅ PluginMarketplace initialized and plugins restored');
        } else {
          console.warn('⚠️ PluginMarketplace class not available, marketplace disabled');
        }
      }

      if (typeof window !== 'undefined' && window.PluginTrackPresets) {
        this.trackPresets = new window.PluginTrackPresets(this);
      }
      if (typeof window !== 'undefined' && window.PluginUiThemes) {
        this.uiThemes = new window.PluginUiThemes(this);
      }
      // 6. Load and register built-in plugins
      await this.loadBuiltinPlugins();
      console.log('✅ Built-in plugins loaded');

      // 7. Set up event listeners
      if (this.initializationAborted) throw new Error('Plugin manager initialization was aborted');
      this.setupEventListeners();
      console.log('✅ Event listeners configured');

      if (this.initializationAborted) throw new Error('Plugin manager initialization was aborted');

      // 8. Set global reference
      if (typeof window !== 'undefined') {
        window.pluginManagerV2 = this;
        // Expose marketplace globally for Plugin Management UI
        if (this.marketplace) {
          window.pluginMarketplace = this.marketplace;
        }
      }

      this.isInitialized = true;
      this.emitEvent('system-initialized', { timestamp: Date.now() });

      console.log('🚀 PluginManagerV2 initialization complete');
    } catch (error) {
      console.error('❌ PluginManagerV2 initialization failed:', error);
      throw error;
    }
  }

  /**
   * Initialize VS Code-inspired architecture components
   * @private
   */
  async _initializeNewArchitecture() {
    try {
      this.extensionService = new ExtensionService({ storageBackend: this.configManager });
      await this.extensionService.initialize();
      this.commandRegistry = this.extensionService.commands;
      this.contributionRegistry = this.extensionService.contributions;
      this.activationService = this.extensionService.activation;
      this.commandRegistry.canExecuteExtension = id =>
        !this.pendingPluginIds.has(id) && this.isPluginCallable(this.getPlugin(id));
    } catch (error) {
      await this.extensionService?.dispose();
      this.extensionService = null;
      this.runtimeError = error.message;
      console.warn('Extension runtime unavailable. Package management only.', error.message);
    }
  }

  /**
   * Load built-in plugins with improved organization
   */
  async loadBuiltinPlugins() {
    console.log('📦 Loading built-in plugins...');

    // Function plugins
    await this.registerBuiltinFunctionPlugins();

    // Visualization plugins
    await this.registerBuiltinVisualizationPlugins();

    // Utility plugins
    await this.registerBuiltinUtilityPlugins();

    console.log(`📊 Loaded plugins: ${this.getTotalPluginCount()} total`);
  }

  /**
   * Register built-in function plugins with better organization
   */
  async registerBuiltinFunctionPlugins() {
    // Genomic Analysis Plugin
  }

  /**
   * Register built-in visualization plugins
   */
  async registerBuiltinVisualizationPlugins() {}

  /**
   * Register built-in utility plugins
   */
  async registerBuiltinUtilityPlugins() {}

  /**
   * Uninstall a plugin from the system
   */
  async uninstallPlugin(pluginId, { keepFiles = false, notify = true } = {}) {
    try {
      console.log(`🗑️ Uninstalling plugin: ${pluginId}`);

      // Find plugin in registries
      let pluginType = null;
      let plugin = null;

      for (const [type, registry] of Object.entries(this.pluginRegistry)) {
        if (registry.has(pluginId)) {
          pluginType = type;
          plugin = registry.get(pluginId);
          break;
        }
      }

      if (!plugin) {
        throw new Error(`Plugin ${pluginId} not found`);
      }

      if (this.pendingPluginIds?.has(pluginId)) throw new Error('Plugin is changing state');
      this.pendingPluginIds?.add(pluginId);
      const previousEnabled = plugin.enabled;
      const warnings = [];
      plugin.enabled = false;
      // A failed deletion must leave the record available for repair/retry.
      try {
        if (!keepFiles) {
          if (!this.pathResolver || typeof window === 'undefined' || !window.electronAPI?.deletePluginFiles) {
            throw new Error('Plugin file deletion is unavailable');
          }
          const deleteResult = await window.electronAPI.deletePluginFiles({
            pluginId,
            installPath: this.pathResolver.getInstallPath(pluginId),
            expectedInstalledSha256: this.marketplace?.installedPlugins?.get(pluginId)?.installedSha256,
          });
          if (Array.isArray(deleteResult?.warnings)) warnings.push(...deleteResult.warnings);
          if (!deleteResult?.success) throw new Error(deleteResult?.error || 'Plugin file deletion failed');
        }
      } catch (error) {
        plugin.enabled = previousEnabled;
        this.pendingPluginIds?.delete(pluginId);
        throw error;
      }
      try {
        await this.removePluginContributions(pluginId);
      } finally {
        this.pendingPluginIds?.delete(pluginId);
      }
      this.api?.clearCache();

      // 3. Remove from registry
      this.pluginRegistry[pluginType].delete(pluginId);

      // 4. Remove metadata and executors
      this.pluginMetadata.delete(pluginId);
      this.pluginExecutors.delete(pluginId);

      // 5. Remove from usage stats
      this.metrics.pluginUsageStats.delete(pluginId);

      // Persist the marketplace removal before reporting success. The event is
      // only a notification; it cannot stand in for a durable receipt.
      if (notify && !keepFiles && this.marketplace?.installedPlugins?.has(pluginId)) {
        await this.marketplace.removeInstalledReceipt(pluginId);
      }
      if (notify) this.emitEvent('plugin-uninstalled', { pluginId, type: pluginType });

      console.log(`✅ Plugin ${pluginId} uninstalled successfully`);

      return {
        success: true,
        pluginId,
        type: pluginType,
        uninstalledAt: Date.now(),
        warnings,
      };
    } catch (error) {
      console.error(`❌ Failed to uninstall plugin ${pluginId}:`, error);
      throw error;
    }
  }

  /**
   * Enhanced plugin registration with validation and metadata
   */
  async registerPlugin(pluginId, pluginDefinition) {
    if (this.runtimeError && !pluginDefinition.codeExecutionBlocked) throw new Error(this.runtimeError);
    this.validatePluginDefinition(pluginDefinition);
    if (
      typeof pluginId !== 'string' ||
      !/^[A-Za-z0-9_-]+$/.test(pluginId) ||
      (pluginDefinition.id !== undefined && pluginDefinition.id !== pluginId)
    ) {
      throw new Error('Invalid or mismatched plugin identity');
    }
    if (this.getPlugin(pluginId) || this.pendingPluginIds.has(pluginId)) {
      throw new Error(`Plugin ${pluginId} is already registered`);
    }
    // An orphan owner record must not be adopted or overwritten.
    if (this.commandRegistry?.getCommandsByExtension(pluginId)?.length || this.extensionContexts.has(pluginId)) {
      throw new Error(`Plugin ${pluginId} already owns registry entries`);
    }
    // Preflight owned commands before touching registries.
    for (const functionName of Object.keys(pluginDefinition.functions || {})) {
      if (this.commandRegistry?.hasCommand(`${pluginId}.${functionName}`)) {
        throw new Error(`Command already registered: ${pluginId}.${functionName}`);
      }
    }
    this.pendingPluginIds.add(pluginId);
    try {
      if (pluginDefinition.enabled === undefined) pluginDefinition.enabled = true;
      if (pluginDefinition.functions && !pluginDefinition.codeExecutionBlocked) {
        await this.initializePluginExecutors(pluginId, pluginDefinition);
      }
      if (this.isPluginCallable(pluginDefinition)) {
        await this._registerWithNewArchitecture(pluginId, pluginDefinition);
      }
      this.pluginRegistry[pluginDefinition.type].set(pluginId, pluginDefinition);
      this.pluginMetadata.set(pluginId, {
        id: pluginId,
        registeredAt: Date.now(),
        loadedAt: null,
        lastExecuted: null,
        executionCount: 0,
        errorCount: 0,
        status: pluginDefinition.codeExecutionBlocked
          ? 'metadata-only'
          : pluginDefinition.enabled === false
            ? 'disabled'
            : 'registered',
      });
      this.pendingPluginIds.delete(pluginId);
      this.emitEvent('plugin-registered', { pluginId, type: pluginDefinition.type });
    } catch (error) {
      this.pluginRegistry[pluginDefinition.type].delete(pluginId);
      this.pluginMetadata.delete(pluginId);
      this.pluginExecutors.delete(pluginId);
      await this.removePluginContributions(pluginId);
      throw error;
    } finally {
      this.pendingPluginIds.delete(pluginId);
    }
  }

  async removePluginContributions(pluginId) {
    this.resourceManager?.cancelPlugin?.(pluginId);
    this.extensionService?.forgetLocalActivation(pluginId);
    this.commandRegistry?.unregisterExtensionCommands(pluginId);
    this.contributionRegistry?.unregisterContributions(pluginId);
    this.activationService?.unregisterExtension(pluginId);
    const context = this.extensionContexts.get(pluginId);
    if (context) {
      await context.dispose();
      this.extensionContexts.delete(pluginId);
    }
  }

  isPluginCallable(plugin) {
    return !!plugin && plugin.enabled !== false && plugin.codeExecutionBlocked !== true;
  }

  queryPlugins({
    pluginId,
    status = 'all',
    category,
    search_term = '',
    limit = 50,
    sort_by = 'name',
    include_functions = true,
    include_metadata = true,
  } = {}) {
    const receipts = this.marketplace?.installedPlugins || new Map();
    const ids = new Set([...receipts.keys(), ...this.pluginMetadata.keys()]);
    const functions = this.getAvailableFunctions();
    const plugins = [];
    for (const id of ids) {
      if (pluginId && pluginId !== id) continue;
      const receipt = receipts.get(id);
      const plugin = this.getPlugin(id);
      const info = plugin || receipt?.manifest || {};
      const enabled = !!plugin && plugin.enabled !== false;
      if (
        (status === 'installed' && !receipt) ||
        (status === 'enabled' && !enabled) ||
        (status === 'disabled' && enabled)
      ) {
        continue;
      }
      if (category && category !== info.category) continue;
      if (
        ![id, info.name, info.description].some(value =>
          String(value || '')
            .toLowerCase()
            .includes(String(search_term).toLowerCase())
        )
      ) {
        continue;
      }
      const names = functions.filter(fn => fn.plugin.id === id).map(fn => fn.name);
      const viewPresets = (this.trackPresets?.listForView?.() || []).filter(item => item.pluginId === id);
      const pluginUiThemes = this.uiThemes?.listForPlugin?.(id) || [];
      const execution = info.execution || 'metadata';
      plugins.push({
        id,
        name: String(info.name || id).slice(0, 128),
        version: info.version || receipt?.version,
        status: this.getPluginStatus(id),
        execution,
        enabled,
        installed: !!receipt,
        pinned: Boolean(receipt?.pinned),
        integrity: receipt?.verificationStatus || 'no-receipt',
        callable: names.length > 0,
        trackPresets: viewPresets.length,
        uiThemes: pluginUiThemes.length,
        ...(viewPresets.length
          ? {
              presets: viewPresets.map(({ presetId, name, active }) => ({
                id: presetId,
                name,
                active,
              })),
            }
          : {}),
        ...(pluginUiThemes.length
          ? {
              themes: pluginUiThemes.map(({ styleId, themeId, name }) => ({
                id: themeId,
                styleId,
                name,
              })),
            }
          : {}),
        ...(include_functions ? { functions: names } : {}),
        ...(include_metadata
          ? { type: info.type, category: info.category, source: receipt?.source || 'application' }
          : {}),
      });
    }
    if (pluginId) {
      return plugins.length ? { success: true, plugin: plugins[0] } : { success: false, error: 'Plugin not found' };
    }
    const key = ['name', 'status', 'version'].includes(sort_by) ? sort_by : 'name';
    plugins.sort((a, b) => String(a[key]).localeCompare(String(b[key]), undefined, { numeric: true }));
    return {
      success: true,
      count: plugins.length,
      plugins: plugins.slice(0, Math.min(200, Math.max(1, Number(limit) || 50))),
    };
  }

  getPluginStatus(pluginId) {
    const plugin = this.getPlugin(pluginId);
    if (!plugin) return 'missing';
    if (plugin.codeExecutionBlocked === true) return 'metadata-only';
    if (plugin.enabled === false) return 'disabled';
    if (this.getAvailableFunctions().some(fn => fn.plugin.id === pluginId)) return 'ready';
    if (
      plugin.type === 'visualization' &&
      [plugin.executor, plugin.renderNetwork, plugin.visualize].some(fn => typeof fn === 'function')
    ) {
      return 'ready';
    }
    return 'blocked';
  }

  async setPluginEnabled(pluginId, enabled) {
    const plugin = this.getPlugin(pluginId);
    if (!plugin || this.pendingPluginIds.has(pluginId)) throw new Error('Plugin is unavailable');
    const old = plugin.enabled !== false;
    if (old === !!enabled) return;
    this.pendingPluginIds.add(pluginId);
    plugin.enabled = false;
    try {
      await this.removePluginContributions(pluginId);
      if (enabled && !plugin.codeExecutionBlocked) {
        await this._registerWithNewArchitecture(pluginId, plugin);
      }
      plugin.enabled = !!enabled;
      const metadata = this.pluginMetadata.get(pluginId);
      if (metadata) {
        metadata.status = plugin.codeExecutionBlocked ? 'metadata-only' : enabled ? 'registered' : 'disabled';
      }
    } catch (error) {
      await this.removePluginContributions(pluginId);
      const metadata = this.pluginMetadata.get(pluginId);
      if (metadata) metadata.status = 'disabled';
      throw error;
    } finally {
      this.pendingPluginIds.delete(pluginId);
      this.api?.clearCache();
      this.emitEvent('plugin-toggled', { pluginId, enabled: plugin.enabled });
    }
  }

  /**
   * Register plugin with new VS Code-inspired architecture
   * @private
   * @param {string} pluginId
   * @param {Object} pluginDefinition
   */
  async _registerWithNewArchitecture(pluginId, pluginDefinition) {
    // Register contributions if ContributionRegistry is available
    if (this.contributionRegistry) {
      const contributions = this._convertToContributions(pluginId, pluginDefinition);
      if (Object.keys(contributions).length > 0) {
        this.contributionRegistry.registerContributions(pluginId, contributions);
      }
    }

    // Register commands if CommandRegistry is available
    if (this.commandRegistry && pluginDefinition.functions) {
      for (const [funcName, funcDef] of Object.entries(pluginDefinition.functions)) {
        if (typeof this.pluginExecutors.get(pluginId)?.get(funcName) !== 'function') continue;
        const commandId = `${pluginId}.${funcName}`;

        this.commandRegistry.registerCommand(
          commandId,
          async params => {
            return await this.executeFunction(pluginId, funcName, params);
          },
          {
            title: funcDef.description || funcName,
            category: pluginDefinition.category || 'Plugins',
            description: funcDef.description || funcName,
            parameters: funcDef.parameters,
            extensionId: pluginId,
          }
        );
      }
    }

    // Register with activation service if available
    if (this.activationService) {
      this.activationService.registerExtension(pluginId, {
        activationEvents: Object.keys(pluginDefinition.functions || {}).map(
          name => 'onCommand:' + pluginId + '.' + name
        ),
        extensionDependencies: [],
      });
    }

    // Create extension context for lifecycle management
    if (typeof ExtensionContext !== 'undefined') {
      const context = new ExtensionContext({
        extension: {
          id: pluginId,
          name: pluginDefinition.name,
          version: pluginDefinition.version,
        },
        extensionPath: `/plugins/${pluginId}`,
        storageBackend: this.configManager,
      });
      this.extensionContexts.set(pluginId, context);
      this.extensionService?.registerLocalActivation(pluginId, async () => {
        if (typeof pluginDefinition.activate === 'function') await pluginDefinition.activate(context);
        if (this.extensionContexts.get(pluginId) !== context) throw new Error('Plugin activation superseded');
        context.markActivated();
      });
    }
  }

  /**
   * Convert legacy plugin definition to contribution format
   * @private
   * @param {string} pluginId
   * @param {Object} pluginDefinition
   * @returns {Object}
   */
  _convertToContributions(pluginId, pluginDefinition) {
    const contributions = {};

    // Convert functions to function contributions
    if (pluginDefinition.functions) {
      contributions.functions = {};

      for (const [funcName, funcDef] of Object.entries(pluginDefinition.functions)) {
        contributions.functions[funcName] = {
          name: funcName,
          description: funcDef.description || '',
          parameters: funcDef.parameters || { type: 'object', properties: {} },
          category: pluginDefinition.category || 'general',
        };
      }
    }

    // Convert visualizations
    if (pluginDefinition.type === 'visualization') {
      contributions.visualizations = {
        [pluginId]: {
          id: pluginId,
          name: pluginDefinition.name,
          description: pluginDefinition.description,
          supportedDataTypes: pluginDefinition.supportedDataTypes || [],
        },
      };
    }

    return contributions;
  }

  /**
   * Validate plugin definition structure
   */
  validatePluginDefinition(definition) {
    const required = ['type', 'name', 'description', 'version'];

    for (const field of required) {
      if (!definition[field]) {
        throw new Error(`Plugin definition missing required field: ${field}`);
      }
    }

    if (!['function', 'visualization', 'utility'].includes(definition.type)) {
      throw new Error(`Invalid plugin type: ${definition.type}`);
    }

    if (definition.codeExecutionBlocked === true) return;
    if (definition.type === 'function' || definition.type === 'utility') {
      if (!definition.functions || Object.keys(definition.functions).length === 0) {
        throw new Error('Function plugins must define at least one function');
      }
    }

    if (definition.type === 'visualization') {
      const hasSupportedDataTypes =
        Array.isArray(definition.supportedDataTypes) && definition.supportedDataTypes.length > 0;
      const hasVisualizationMethod =
        typeof definition.executor === 'function' ||
        typeof definition.renderNetwork === 'function' ||
        typeof definition.visualize === 'function';

      if (!hasSupportedDataTypes || !hasVisualizationMethod) {
        throw new Error('Visualization plugins must define supportedDataTypes and a callable visualization method');
      }
    }
  }

  /**
   * Initialize plugin executors
   */
  async initializePluginExecutors(pluginId, pluginDefinition) {
    const executors = new Map();

    for (const [funcName, funcDef] of Object.entries(pluginDefinition.functions)) {
      try {
        // Load executor
        const executor = await this.loadExecutor(funcDef.executor);
        executors.set(funcName, executor);
      } catch (error) {
        console.error(`Failed to load executor for ${pluginId}.${funcName}:`, error);
        throw error;
      }
    }

    this.pluginExecutors.set(pluginId, executors);
  }

  /**
   * Load plugin executor function
   */
  async loadExecutor(executorPath) {
    // For now, return a reference to the executor
    // In future versions, this could load from external modules
    return executorPath;
  }

  /**
   * 🔒 SECURITY: Validate that a plugin is enabled before execution
   * @param {string} pluginId - Plugin ID to validate
   * @param {Object} plugin - Plugin object (optional, will be fetched if not provided)
   * @throws {Error} If plugin is disabled
   */
  validatePluginEnabled(pluginId, plugin = null) {
    const targetPlugin = plugin || this.getPlugin(pluginId);

    if (!targetPlugin) {
      throw new Error(`Plugin not found: ${pluginId}`);
    }

    if (targetPlugin.enabled === false) {
      const pluginName = targetPlugin.name || pluginId;
      console.error(`🚫 [PluginManagerV2] Blocked execution of disabled plugin: ${pluginId}`);
      throw new Error(`Plugin "${pluginName}" is disabled. Please enable it in Plugin Management before use.`);
    }

    if (this.pendingPluginIds?.has(pluginId)) throw new Error(`Plugin ${pluginId} is changing state`);
    if (targetPlugin.codeExecutionBlocked === true) {
      throw new Error(`Plugin "${pluginId}" is metadata-only; downloaded code execution is blocked.`);
    }
    return true;
  }

  /**
   * Execute plugin function with resource management
   */
  async executeFunction(pluginId, functionName, parameters = {}, signal) {
    const startTime = performance.now();
    let executionId = null;
    const resources = this.resourceManager;
    let outcome = 'error';

    try {
      // Check if plugin exists
      const plugin = this.getPlugin(pluginId);
      if (!plugin) {
        throw new Error(`Plugin not found: ${pluginId}`);
      }

      // 🔒 SECURITY: Validate plugin is enabled
      this.validatePluginEnabled(pluginId, plugin);

      const functionDef = Object.hasOwn(plugin.functions || {}, functionName) ? plugin.functions[functionName] : null;
      if (!functionDef) {
        // Only the exact command ID owned by this plugin is eligible.
        const commandId = `${pluginId}.${functionName}`;
        const command = this.commandRegistry?.getCommand(commandId);
        if (command?.extensionId === pluginId) {
          return await this.commandRegistry.executeCommand(commandId, parameters);
        }

        throw new Error(`Function not found: ${functionName} in plugin ${pluginId}`);
      }

      // Validate parameters
      this.validateParameters(parameters, functionDef.parameters);

      signal?.throwIfAborted();
      const generation = this.extensionContexts.get(pluginId);
      await this.extensionService?.activateLocal(pluginId);
      signal?.throwIfAborted();
      // Request execution slot if resource management is enabled
      if (this.resourceManager) {
        const request = await this.resourceManager.requestExecution(
          pluginId,
          functionName,
          plugin.priority || 'normal'
        );

        if (!request.granted) {
          throw new Error(`Execution denied: ${request.reason}`);
        }

        executionId = request.executionId;
        signal = signal ? AbortSignal.any([signal, request.signal]) : request.signal;
      }

      // Execute function
      signal?.throwIfAborted();
      if (this.getPlugin(pluginId) !== plugin || this.extensionContexts.get(pluginId) !== generation) {
        throw new Error('Plugin registration changed');
      }
      const result = await this.executePluginFunction(pluginId, functionName, parameters, signal);
      signal?.throwIfAborted();

      const protocol = globalThis.ToolResult || require('../../shared/tool-result');
      const status = protocol.status(result);
      const duration = performance.now() - startTime;
      this.updateExecutionMetrics(pluginId, functionName, duration, status === 'success');
      if (status === 'success') outcome = 'success';
      this.emitEvent(status === 'success' ? 'function-executed' : 'function-error', {
        pluginId,
        functionName,
        executionStatus: status,
        executionTime: duration,
      });
      return result;
    } catch (error) {
      // Update error metrics
      this.updateExecutionMetrics(pluginId, functionName, performance.now() - startTime, false);

      this.emitEvent('function-error', {
        pluginId,
        functionName,
        executionStatus:
          error.name === 'AbortError' ? 'cancelled' : error.name === 'TimeoutError' ? 'timeout' : 'failed',
        executionTime: performance.now() - startTime,
      });

      throw error;
    } finally {
      if (executionId) resources.releaseExecution(executionId, outcome);
    }
  }

  /**
   * Execute plugin function by full name (pluginId.functionName)
   */
  async executeFunctionByName(fullName, parameters = {}, signal) {
    const [pluginId, ...functionParts] = fullName.split('.');
    const functionName = functionParts.join('.');
    if (!pluginId || !functionName) {
      throw new Error('Invalid function name format. Use: pluginId.functionName');
    }

    return await this.executeFunction(pluginId, functionName, parameters, signal);
  }

  /**
   * Execute the actual plugin function
   */
  async executePluginFunction(pluginId, functionName, parameters, signal) {
    const plugin = this.getPlugin(pluginId);
    this.validatePluginEnabled(pluginId, plugin);
    const functionDef = Object.hasOwn(plugin.functions || {}, functionName) ? plugin.functions[functionName] : null;
    if (!functionDef) throw new Error('Plugin function not found');
    this.validateParameters(parameters, functionDef.parameters);

    // Get executor
    const executors = this.pluginExecutors.get(pluginId);
    const executorPath = executors?.get(functionName);

    // Create execution context
    const context = {
      api: this.api,
      pluginId,
      functionName,
      parameters,
      signal,
      utils: this.getUtilityFunctions(),
    };

    // Execute based on executor type
    if (typeof executorPath === 'string') {
      return await this.executeByPath(executorPath, context);
    } else if (typeof executorPath === 'function') {
      return await executorPath(context);
    } else {
      throw new Error(`Invalid executor type for ${pluginId}.${functionName}`);
    }
  }

  /**
   * Execute function by path (legacy compatibility)
   */
  async executeByPath(executorPath, context) {
    throw new Error('Legacy executor paths are no longer supported');
  }

  /**
   * Get utility functions for plugin execution
   */
  getUtilityFunctions() {
    return {
      // Utility functions that plugins can use
      calculateGC: sequence => {
        const g = (sequence.match(/G/gi) || []).length;
        const c = (sequence.match(/C/gi) || []).length;
        const total = sequence.length;
        return total > 0 ? ((g + c) / total) * 100 : 0;
      },

      reverseComplement: sequence => {
        const complement = { A: 'T', T: 'A', G: 'C', C: 'G', N: 'N' };
        return sequence
          .toUpperCase()
          .split('')
          .reverse()
          .map(base => complement[base] || 'N')
          .join('');
      },
    };
  }

  /**
   * Validate function parameters
   */
  validateParameters(parameters, schema) {
    if (!schema || !schema.properties) return;

    // Check required parameters
    if (schema.required) {
      for (const required of schema.required) {
        if (!(required in parameters)) {
          throw new Error(`Missing required parameter: ${required}`);
        }
      }
    }

    // Validate parameter types
    for (const [paramName, paramSchema] of Object.entries(schema.properties)) {
      if (paramName in parameters) {
        const value = parameters[paramName];
        if (!this.validateParameterType(value, paramSchema)) {
          throw new Error(`Invalid type for parameter ${paramName}: expected ${paramSchema.type}`);
        }
      }
    }
  }

  /**
   * Validate parameter type
   */
  validateParameterType(value, schema) {
    switch (schema.type) {
      case 'string':
        return typeof value === 'string';
      case 'number':
        return typeof value === 'number' && !isNaN(value);
      case 'boolean':
        return typeof value === 'boolean';
      case 'array':
        return Array.isArray(value);
      case 'object':
        return typeof value === 'object' && value !== null && !Array.isArray(value);
      default:
        return true;
    }
  }

  /**
   * Update execution metrics
   */
  updateExecutionMetrics(pluginId, functionName, executionTime, success) {
    this.metrics.totalExecutions++;

    if (success) {
      this.metrics.successfulExecutions++;
    } else {
      this.metrics.failedExecutions++;
    }

    // Update average execution time
    this.metrics.averageExecutionTime =
      (this.metrics.averageExecutionTime * (this.metrics.totalExecutions - 1) + executionTime) /
      this.metrics.totalExecutions;

    // Update plugin-specific stats
    const pluginKey = `${pluginId}.${functionName}`;
    if (!this.metrics.pluginUsageStats.has(pluginKey)) {
      this.metrics.pluginUsageStats.set(pluginKey, {
        executions: 0,
        totalTime: 0,
        errors: 0,
      });
    }

    const stats = this.metrics.pluginUsageStats.get(pluginKey);
    stats.executions++;
    stats.totalTime += executionTime;
    if (!success) stats.errors++;

    // Update plugin metadata
    const metadata = this.pluginMetadata.get(pluginId);
    if (metadata) {
      metadata.lastExecuted = Date.now();
      metadata.executionCount++;
      if (!success) metadata.errorCount++;
    }
  }

  /**
   * Get plugin by ID
   */
  getPlugin(pluginId) {
    for (const registry of Object.values(this.pluginRegistry)) {
      if (registry.has(pluginId)) {
        return registry.get(pluginId);
      }
    }
    return null;
  }

  /**
   * Get all available functions for LLM integration
   */
  getAvailableFunctions() {
    const functions = [];
    for (const [type, registry] of Object.entries(this.pluginRegistry)) {
      for (const [pluginId, plugin] of registry) {
        if (!this.isPluginCallable(plugin) || this.pendingPluginIds?.has(pluginId)) continue;
        const metadata = {
          id: pluginId,
          name: plugin.name,
          version: plugin.version,
          category: plugin.category || type,
          type,
        };
        for (const [name, definition] of Object.entries(plugin.functions || {})) {
          if (typeof this.pluginExecutors.get(pluginId)?.get(name) !== 'function') continue;
          functions.push({
            name: `${pluginId}.${name}`,
            description: definition.description,
            parameters: definition.parameters,
            plugin: metadata,
          });
        }
        for (const id of this.commandRegistry?.getCommandsByExtension(pluginId) || []) {
          const command = this.commandRegistry.getCommand(id);
          // No aliases or suffix matching: only exact, owned declarations.
          if (
            !id.startsWith(`${pluginId}.`) ||
            command?.extensionId !== pluginId ||
            !command.parameters ||
            functions.some(fn => fn.name === id)
          ) {
            continue;
          }
          functions.push({
            name: id,
            commandId: id,
            description: command.description,
            parameters: command.parameters,
            plugin: metadata,
          });
        }
      }
    }
    return functions;
  }

  /**
   * Get all available visualizations
   */
  getAvailableVisualizations() {
    const visualizations = [];

    for (const [pluginId, plugin] of this.pluginRegistry.visualization) {
      visualizations.push({
        id: pluginId,
        name: plugin.name,
        description: plugin.description,
        supportedDataTypes: plugin.supportedDataTypes,
        version: plugin.version,
      });
    }

    return visualizations;
  }

  /**
   * Execute visualization plugin by tool call format
   * Supports both "pluginId.visualize" and "pluginId.renderNetwork" tool calls
   * @param {string} toolName - Full tool name (e.g., "protein-interaction-network.visualize")
   * @param {Object} parameters - Tool parameters including data
   * @returns {Promise<HTMLElement|Object>} Visualization result or DOM element
   */
  async executeVisualizationTool(toolName, parameters = {}) {
    const parts = toolName.split('.');
    if (parts.length < 2) {
      throw new Error(`Invalid visualization tool name format: ${toolName}. Use: pluginId.functionName`);
    }

    const pluginId = parts[0];
    if (parts.length !== 2 || !['visualize', 'renderNetwork'].includes(parts[1])) {
      throw new Error('Unknown visualization tool');
    }

    console.log(`🎨 [PluginManagerV2] Executing visualization tool: ${toolName}`);

    // Check if this is a visualization plugin
    if (!this.pluginRegistry.visualization.has(pluginId)) {
      // Try function plugins for backward compatibility
      if (this.pluginRegistry.function.has(pluginId)) {
        return await this.executeFunctionByName(toolName, parameters);
      }
      throw new Error(`Visualization plugin not found: ${pluginId}`);
    }

    const plugin = this.pluginRegistry.visualization.get(pluginId);

    // 🔒 SECURITY: Validate plugin is enabled
    this.validatePluginEnabled(pluginId, plugin);

    const data = parameters.data || parameters;

    // Execute visualization using the correct method
    // Priority: executor > renderNetwork > visualize
    try {
      let result;

      if (plugin.executor && typeof plugin.executor === 'function') {
        console.log(`🎨 [PluginManagerV2] Using plugin.executor for ${pluginId}`);
        result = await plugin.executor(data);
      } else if (plugin.renderNetwork && typeof plugin.renderNetwork === 'function') {
        console.log(`🎨 [PluginManagerV2] Using plugin.renderNetwork for ${pluginId}`);
        result = await plugin.renderNetwork(data);
      } else if (plugin.visualize && typeof plugin.visualize === 'function') {
        console.log(`🎨 [PluginManagerV2] Using plugin.visualize for ${pluginId}`);
        result = await plugin.visualize(data);
      } else {
        throw new Error(
          `Plugin ${pluginId} does not have a valid visualization method (executor/renderNetwork/visualize)`
        );
      }

      console.log(`✅ [PluginManagerV2] Visualization tool ${toolName} executed successfully`);

      // Update metrics
      this.metrics.totalExecutions++;
      this.metrics.successfulExecutions++;

      // Emit event
      this.emitEvent('visualization-executed', {
        pluginId,
        toolName,
        success: true,
      });

      return result;
    } catch (error) {
      console.error(`❌ [PluginManagerV2] Visualization tool ${toolName} failed:`, error);

      this.metrics.totalExecutions++;
      this.metrics.failedExecutions++;

      this.emitEvent('visualization-error', {
        pluginId,
        toolName,
        error: error.message,
      });

      throw error;
    }
  }

  /**
   * Check if a tool name refers to a visualization plugin
   * 🔒 SECURITY: Only returns true for ENABLED visualization plugins
   * @param {string} toolName - Tool name to check
   * @returns {boolean}
   */
  isVisualizationTool(toolName) {
    if (!toolName || !toolName.includes('.')) {
      return false;
    }

    const pluginId = toolName.split('.')[0];
    if (!this.pluginRegistry.visualization.has(pluginId)) {
      return false;
    }

    // 🔒 SECURITY: Only return true if plugin is enabled
    const plugin = this.pluginRegistry.visualization.get(pluginId);
    return (
      this.isPluginCallable(plugin) &&
      !this.pendingPluginIds?.has(pluginId) &&
      /\.(visualize|renderNetwork)$/.test(toolName)
    );
  }

  /**
   * Get system statistics
   */
  getSystemStats() {
    const stats = {
      plugins: {
        total: this.getTotalPluginCount(),
        byType: {
          function: this.pluginRegistry.function.size,
          visualization: this.pluginRegistry.visualization.size,
          utility: this.pluginRegistry.utility.size,
        },
      },
      execution: { ...this.metrics },
      resources: this.resourceManager ? this.resourceManager.getResourceStats() : null,
      api: this.api ? this.api.getStats() : null,
    };

    // Add new architecture stats if available
    if (this.contributionRegistry) {
      stats.contributions = this.contributionRegistry.getStats();
    }

    if (this.commandRegistry) {
      stats.commands = this.commandRegistry.getStats();
    }

    if (this.activationService) {
      stats.activation = this.activationService.getStats();
    }

    if (this.extensionService) {
      stats.extensionService = this.extensionService.getStats();
    }

    stats.extensionContexts = this.extensionContexts.size;
    stats.newArchitectureEnabled = !!this.extensionService;
    stats.runtimeError = this.runtimeError || null;

    return stats;
  }

  /**
   * Get total plugin count
   */
  getTotalPluginCount() {
    return Object.values(this.pluginRegistry).reduce((total, registry) => total + registry.size, 0);
  }

  /**
   * Get ChatBox system prompt section from all plugins
   */
  getPluginSystemPromptSection() {
    const tools = this.getAvailableFunctions();
    if (!tools.length) return '';
    // List only current callable identities, not independently registered prompts.
    return '\n\nPLUGIN SYSTEM TOOLS:\n' + tools.map(tool => tool.name).join('\n');
  }

  /**
   * Get plugin tool categories for ChatBox
   */
  getPluginToolCategories() {
    const categories = Object.create(null);
    for (const tool of this.getAvailableFunctions()) {
      const category = String(tool.plugin.category || 'plugins').toUpperCase();
      if (!categories[category]) categories[category] = [];
      categories[category].push(tool.name);
    }
    return categories;
  }

  /**
   * Get all plugin functions for tool listing
   */
  getAllPluginFunctions() {
    return this.getAvailableFunctions();
  }

  /**
   * Setup event listeners
   */
  setupEventListeners() {
    // Resource management events
    if (this.resourceManager) {
      if (typeof window !== 'undefined') {
        this.onResource = event => this.emitEvent('resource-event', event.detail);
        window.addEventListener('plugin-resource-event', this.onResource);
      }
    }
  }

  /**
   * Emit system events
   */
  emitEvent(eventType, data) {
    const event = new CustomEvent('plugin-system-event', {
      detail: { type: eventType, data, timestamp: Date.now() },
    });

    this.eventBus.dispatchEvent(event);

    // Also emit to window for global event handling
    if (typeof window !== 'undefined') {
      window.dispatchEvent(event);
    }

    console.log(`🔔 Plugin system event: ${eventType}`, data);
  }

  /**
   * Add event listener
   */
  on(eventType, callback) {
    const listener = event => {
      if (event.detail.type === eventType) {
        callback(event.detail.data);
      }
    };
    this.eventBus.addEventListener('plugin-system-event', listener);
    return () => this.eventBus.removeEventListener('plugin-system-event', listener);
  }

  /**
   * Cleanup and destroy
   */
  destroy() {
    console.log('🧹 Destroying PluginManagerV2...');

    // Stop resource manager
    if (this.resourceManager) {
      this.resourceManager.destroy();
    }

    this.trackPresets?.dispose();
    this.uiThemes?.dispose();
    this.marketplace?.destroy();
    if (this.onResource) window.removeEventListener('plugin-resource-event', this.onResource);
    this.extensionService?.dispose().catch(console.error);
    this.extensionService = this.contributionRegistry = this.commandRegistry = this.activationService = null;
    this.isInitialized = false;

    // Dispose extension contexts
    for (const context of this.extensionContexts.values()) {
      if (context && typeof context.dispose === 'function') {
        context.dispose().catch(console.error);
      }
    }
    this.extensionContexts.clear();

    // Clear registries
    Object.values(this.pluginRegistry).forEach(registry => registry.clear());
    this.pluginMetadata.clear();
    this.pluginExecutors.clear();

    // Clear references
    this.api = null;
    this.resourceManager = null;

    this.emitEvent('system-destroyed', { timestamp: Date.now() });
    console.log('✅ PluginManagerV2 destroyed');
  }

  /**
   * Dynamically load and instantiate a plugin from its index.js
   * Caches the instance on the plugin definition for reuse
   * @private
   */
  async _loadPluginInstance(pluginId, plugin) {
    // Check cache first
    if (plugin._instance) {
      return plugin._instance;
    }

    console.warn(
      `[PluginManagerV2] Dynamic plugin module loading is disabled for '${pluginId}' until a sandboxed plugin host is available`
    );
    plugin.codeExecutionBlocked = true;
    return null;
  }

  /**
   * Resolve possible method names for a given function name
   * @private
   */
  _resolvePluginMethodNames(functionName) {
    const names = [functionName, functionName + 'Network', functionName + 'Visualization', functionName + 'Data'];

    // Specific known patterns from common plugins
    const knownPatterns = {
      visualize: ['visualizeNetwork', 'visualize'],
      renderNetwork: ['renderNetwork', 'visualizeNetwork'],
      layout: ['changeLayout', 'setLayout', 'updateLayout'],
      search: ['searchProteins', 'search'],
      analyze: ['analyzeNetwork', 'analyze'],
    };

    if (knownPatterns[functionName]) {
      names.push(...knownPatterns[functionName]);
    }

    // Deduplicate
    return [...new Set(names)];
  }
}

// Export for module systems
if (typeof module !== 'undefined' && module.exports) {
  module.exports = PluginManagerV2;
} else if (typeof window !== 'undefined') {
  window.PluginManagerV2 = PluginManagerV2;
}

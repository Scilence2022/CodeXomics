/**
 * PluginMarketplace - Advanced plugin distribution and management system
 * Supports multiple plugin sources, dependency resolution, and secure installation
 */
console.log('📦 [DEBUG] PluginMarketplace.js file loaded at:', new Date().toISOString());

class PluginMarketplace {
  constructor(pluginManagerV2, configManager, options = {}) {
    console.log('📦 [DEBUG] PluginMarketplace constructor called');
    this.pluginManager = pluginManagerV2;
    this.configManager = configManager;
    this.options = {
      enableSecurityValidation: false, // Optional static package checks; downloaded code execution stays blocked
      enableDependencyResolution: true,
      enableAutoUpdates: false,
      cacheTimeout: 3600000, // 1 hour
      maxConcurrentDownloads: 3,
      ...options,
    };

    // Core components
    this.marketplaceSources = new Map();
    this.installedPlugins = new Map();
    this.downloadQueue = new Map();
    this.dependencyResolver = null;
    this.securityValidator = null;
    this.updateManager = null;

    // Cache and state
    this.pluginCache = new Map();
    this.searchCache = new Map();
    this.lastCacheUpdate = 0;
    this.isInitialized = false;
    this._initializationPromise = null;

    // Event system
    this.eventBus = new EventTarget();

    // Statistics
    this.stats = {
      totalSearches: 0,
      totalInstalls: 0,
      totalUpdates: 0,
      failedInstalls: 0,
      securityBlocks: 0,
    };

    console.log('🛒 PluginMarketplace initializing...');
    // Store the promise so callers can wait for initialization
    this._initializationPromise = this.initialize();
  }

  /**
   * Wait for marketplace initialization to complete
   * @returns {Promise<void>}
   */
  async waitForInitialization() {
    if (this.isInitialized) {
      return;
    }
    if (this._initializationPromise) {
      await this._initializationPromise;
    }
  }

  /**
   * Initialize the marketplace system
   */
  async initialize() {
    try {
      console.log('🛒 Starting PluginMarketplace initialization...');

      // 1. Initialize dependency resolver
      this.dependencyResolver = new PluginDependencyResolver(this);
      console.log('✅ Dependency resolver initialized');

      // 2. Initialize security validator
      this.securityValidator = new PluginSecurityValidator(this.options);
      console.log('✅ Security validator initialized');

      // 3. Initialize update manager
      await this.configManager?.waitForInitialization?.();
      this.updateManager = new PluginUpdateManager(this);
      await this.updateManager.ready;
      console.log('✅ Update manager initialized');

      // 4. Load configured marketplace sources
      await this.loadMarketplaceSources();
      console.log('✅ Marketplace sources loaded');

      // 5. Load installed plugins registry
      await this.loadInstalledPlugins();
      console.log('✅ Installed plugins registry loaded');

      // 6. Setup event listeners
      this.setupEventListeners();
      console.log('✅ Event listeners configured');

      // 7. Start background services
      this.startBackgroundServices();
      console.log('✅ Background services started');

      this.isInitialized = true;
      this.emitEvent('marketplace-initialized', { timestamp: Date.now() });

      console.log('🚀 PluginMarketplace initialization complete');
    } catch (error) {
      console.error('❌ PluginMarketplace initialization failed:', error);
      throw error;
    }
  }

  /**
   * Load configured marketplace sources
   */
  async loadMarketplaceSources() {
    // Default sources
    this.defaultSources = [
      { id: 'localhost', url: 'http://127.0.0.1:3001/api/v1', priority: 0, enabled: true },
      { id: 'official', url: 'https://plugins.genomeexplorer.org/api/v1', priority: 1, enabled: false },
      { id: 'community', url: 'https://community-plugins.genomeexplorer.org/api/v1', priority: 2, enabled: false },
    ];

    // Load from config or use defaults
    const configuredSources = this.configManager?.get('marketplace.sources') || this.defaultSources;

    for (const source of configuredSources) {
      if (source.enabled) {
        this.marketplaceSources.set(source.id, {
          ...source,
          lastSync: 0,
          syncInProgress: false,
          errorCount: 0,
          plugins: new Map(),
        });
      }
    }

    this.syncSourcesToMain();
    console.log(`📦 Loaded ${this.marketplaceSources.size} marketplace sources`);
  }

  syncSourcesToMain() {
    if (typeof window === 'undefined' || typeof window.electronAPI?.syncMarketplaceSources !== 'function') {
      return Promise.resolve();
    }
    const sources = [...this.marketplaceSources.values()]
      .filter(source => source?.enabled && typeof source.id === 'string' && typeof source.url === 'string')
      .map(source => ({ id: source.id, url: source.url, enabled: true }));
    return window.electronAPI.syncMarketplaceSources(sources).catch(() => {});
  }

  /**
   * Load installed plugins registry and restore them to PluginManagerV2
   */
  async loadInstalledPlugins() {
    // Wait for ConfigManager to finish initializing before reading data
    if (this.configManager && this.configManager.waitForInitialization) {
      await this.configManager.waitForInitialization();
      console.log('✅ ConfigManager initialization complete, loading installed plugins...');
    }

    const legacy = this.configManager?.get('marketplace.installed') || {};
    this.registry = window.electronAPI?.pluginInstallations;
    if (this.registry) {
      this.unsubscribeRegistry = this.registry.subscribe(() => this.refreshRegistry());
      this.snapshot = await this.registry.snapshot(legacy);
    }
    const installedData = this.snapshot?.records || legacy;
    for (const [pluginId, pluginInfo] of Object.entries(installedData)) {
      this.installedPlugins.set(pluginId, {
        id: pluginId,
        version: pluginInfo.version,
        source: pluginInfo.source,
        installedAt: new Date(pluginInfo.installedAt),
        dependencies: pluginInfo.dependencies || [],
        autoUpdate: pluginInfo.autoUpdate !== false,
        ...pluginInfo,
      });
    }

    console.log(`📋 Loaded ${this.installedPlugins.size} installed plugins from registry`);

    // Restore installed plugins to PluginManagerV2
    await this.restoreInstalledPlugins();
    if (this.registry) {
      this.onFocus = () => this.refreshRegistry();
      window.addEventListener('focus', this.onFocus);
    }
  }

  /**
   * Restore installed plugins by re-registering them with PluginManagerV2
   * Verify on-disk receipts before restoring metadata; never trust a registry-only fallback.
   */
  checkCompatibility(manifest) {
    const engines = manifest?.engines;
    if (engines?.codexomics || engines?.pluginApi) {
      const host = typeof module !== 'undefined' && module.exports ? require('../../version') : window.VERSION_INFO;
      const versions =
        typeof module !== 'undefined' && module.exports ? require('./PluginVersionUtils') : window.PluginVersionUtils;
      if (
        (engines.codexomics && !versions.satisfies(host.version, engines.codexomics)) ||
        (engines.pluginApi && !versions.satisfies(host.pluginApiVersion, engines.pluginApi))
      ) {
        throw new Error('Incompatible application or plugin API version');
      }
    }
  }

  async restoreInstalledPlugins(onlyIds) {
    const results = [];
    for (const [pluginId, pluginInfo] of this.installedPlugins) {
      if (onlyIds && !onlyIds.has(pluginId)) continue;
      try {
        const disk = await this.verifyInstalledPackage(pluginInfo);
        this.checkCompatibility(disk.manifest);
        const registered = this.pluginManager.getPlugin(pluginId);
        if (
          registered &&
          (registered.id !== pluginId ||
            registered.version !== pluginInfo.version ||
            registered.codeExecutionBlocked !== true)
        ) {
          throw new Error('Runtime registration does not match verified package');
        }
        if (!registered) {
          const manifest = this.preparePluginDefinitionForRegistration(pluginId, {
            ...disk.manifest,
            codeExecutionBlocked: true,
          });
          await this.pluginManager.registerPlugin(pluginId, manifest);
        }
        if (!this.pluginManager.getPlugin(pluginId)) throw new Error('Plugin registration was not verified');
        pluginInfo.verificationStatus = 'verified';
        pluginInfo.autoUpdate = false;
        results.push({ pluginId, success: true });
      } catch (error) {
        pluginInfo.verificationStatus =
          this.validDigest(pluginInfo.packageSha256) && this.validDigest(pluginInfo.installedSha256)
            ? 'verification-failed'
            : 'legacy-unverified';
        pluginInfo.autoUpdate = false;
        results.push({ pluginId, success: false, error: error.message });
        this.emitEvent('plugin-verification-failed', { pluginId, error: error.message });
      }
    }
    return results;
  }

  validDigest(value) {
    return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  }

  async verifyInstalledPackage(info) {
    if (!info || !this.validDigest(info.packageSha256) || !this.validDigest(info.installedSha256)) {
      throw new Error('Installed plugin provenance is unverified');
    }
    if (!window.electronAPI?.loadPluginFromDisk) throw new Error('Plugin disk verification unavailable');
    const disk = await window.electronAPI.loadPluginFromDisk({
      pluginId: info.id,
      installPath: this.pluginManager.pathResolver.getInstallPath(info.id),
    });
    if (
      !disk?.success ||
      disk.attested !== true ||
      disk.manifest?.id !== info.id ||
      disk.manifest?.version !== info.version ||
      disk.packageSha256 !== info.packageSha256 ||
      disk.installedSha256 !== info.installedSha256
    ) {
      throw new Error(disk?.error || 'Installed plugin package receipt mismatch');
    }
    return disk;
  }

  sourceBinding(source) {
    if (!source || typeof source.id !== 'string' || typeof source.url !== 'string') {
      throw new Error('Marketplace source identity is missing');
    }
    const configured = this.marketplaceSources?.get(source.id);
    if (!configured?.enabled || configured.url !== source.url) {
      throw new Error('Marketplace source changed or disabled');
    }
    const url = new URL(source.url);
    if (
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !(
        url.protocol === 'https:' ||
        (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
      )
    ) {
      throw new Error('Unsafe marketplace source URL');
    }
    return { id: source.id, url: source.url };
  }

  dependencyFingerprint(dependencies = []) {
    if (!Array.isArray(dependencies)) throw new Error('Invalid dependency metadata');
    const seen = new Set();
    return JSON.stringify(
      dependencies
        .map(dep => {
          if (
            !dep ||
            typeof dep.id !== 'string' ||
            !/^[A-Za-z0-9_-]{1,128}$/.test(dep.id) ||
            typeof dep.version !== 'string' ||
            seen.has(dep.id)
          ) {
            throw new Error('Invalid dependency metadata');
          }
          seen.add(dep.id);
          return [dep.id, dep.version];
        })
        .sort((a, b) => a[0].localeCompare(b[0]))
    );
  }

  selectRelease(plugin, range = '*') {
    if (!Array.isArray(plugin?.releases)) return plugin;
    const versions =
      typeof module !== 'undefined' && module.exports ? require('./PluginVersionUtils') : window.PluginVersionUtils;
    const host = typeof module !== 'undefined' && module.exports ? require('../../version') : window.VERSION_INFO;
    const compatible = plugin.releases
      .filter(item => {
        try {
          return (
            item.id === plugin.id &&
            item.downloadAvailable &&
            !item.withdrawn &&
            versions.satisfies(item.version, range) &&
            (!item.engines?.codexomics || versions.satisfies(host.version, item.engines.codexomics)) &&
            (!item.engines?.pluginApi || versions.satisfies(host.pluginApiVersion, item.engines.pluginApi))
          );
        } catch {
          return false;
        }
      })
      .sort((a, b) => versions.compare(b.version, a.version));
    if (!compatible.length) {
      return {
        ...plugin,
        downloadAvailable: false,
        unavailableReason: plugin.downloadAvailable ? 'No compatible release' : 'No verified archive',
      };
    }
    return { ...compatible[0], source: plugin.source, releases: plugin.releases };
  }

  catalogBinding(plugin) {
    if (
      !plugin ||
      plugin.downloadAvailable === false ||
      typeof plugin.id !== 'string' ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(plugin.id) ||
      typeof plugin.version !== 'string' ||
      this.compareVersions(plugin.version, plugin.version) !== 0
    ) {
      throw new Error('Invalid plugin catalog identity');
    }
    const source = this.sourceBinding(plugin.source);
    // The published archive hash and the canonical inspected contents hash are
    // different digests. Both are required; a local checksum alone is not provenance.
    const archiveSha256 = plugin.archiveSha256 || plugin.packageSha256;
    const packageSha256 = plugin.security?.checksum;
    if (
      !this.validDigest(archiveSha256) ||
      !this.validDigest(packageSha256) ||
      (plugin.packageSha256 && plugin.packageSha256 !== archiveSha256) ||
      (plugin.security?.archiveSha256 && plugin.security.archiveSha256 !== archiveSha256)
    ) {
      throw new Error('Marketplace package has no verified catalog digests');
    }
    const downloadUrl =
      source.url.replace(/\/+$/, '') +
      '/plugins/' +
      encodeURIComponent(plugin.id) +
      '/' +
      encodeURIComponent(plugin.version) +
      '/download';
    if (plugin.downloadUrl && plugin.downloadUrl !== downloadUrl) {
      throw new Error('Marketplace download URL does not match catalog source');
    }
    return { source, archiveSha256, packageSha256, downloadUrl };
  }

  /**
   * Create a default visualization renderer for marketplace-installed plugins
   * Since functions cannot be serialized to JSON, we need to recreate them on restore
   * @param {string} pluginId - Plugin identifier
   * @param {string} pluginName - Plugin display name
   * @returns {Function} A function that renders network data as SVG
   */
  createDefaultVisualizationRenderer(pluginId, pluginName) {
    return async function renderNetworkVisualization(data) {
      console.log(`🎨 Rendering visualization for ${pluginName}...`);
      console.log('🔍 Data received:', {
        dataType: typeof data,
        hasNodes: data?.nodes !== undefined,
        hasEdges: data?.edges !== undefined,
        data,
      });

      // Validate input data
      if (!data || typeof data !== 'object') {
        const error = 'Invalid data: expected object with nodes and edges';
        console.error(error, data);
        const errorDiv = document.createElement('div');
        errorDiv.style.cssText =
          'padding: 20px; color: #f56565; background: #fff5f5; border: 1px solid #feb2b2; border-radius: 8px;';
        errorDiv.innerHTML = `<strong>❌ Rendering Error:</strong><br>${error}`;
        return errorDiv;
      }

      // Parse data if needed
      if (typeof data === 'string') {
        try {
          data = JSON.parse(data);
        } catch (e) {
          console.error('Failed to parse data:', e);
          const errorDiv = document.createElement('div');
          errorDiv.style.cssText =
            'padding: 20px; color: #f56565; background: #fff5f5; border: 1px solid #feb2b2; border-radius: 8px;';
          errorDiv.innerHTML = `<strong>❌ Parse Error:</strong><br>${e.message}`;
          return errorDiv;
        }
      }

      // Validate data structure
      const nodes = data.nodes || [];
      const edges = data.edges || [];

      // Create container
      const container = document.createElement('div');
      container.className = 'plugin-network-container';
      container.style.cssText = `
                width: 100%;
                height: 600px;
                background: linear-gradient(135deg, #f5f7fa 0%, #e4e8ec 100%);
                border: 1px solid #ddd;
                border-radius: 8px;
                position: relative;
                overflow: hidden;
            `;

      // Create SVG canvas
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('width', '100%');
      svg.setAttribute('height', '100%');
      svg.setAttribute('viewBox', '0 0 800 600');
      container.appendChild(svg);

      // Calculate node positions (simple force-directed layout simulation)
      const width = 800;
      const height = 600;
      const centerX = width / 2;
      const centerY = height / 2;
      const radius = Math.min(width, height) * 0.35;

      const nodePositions = new Map();
      nodes.forEach((node, i) => {
        const angle = (2 * Math.PI * i) / nodes.length;
        nodePositions.set(node.id, {
          x: centerX + radius * Math.cos(angle),
          y: centerY + radius * Math.sin(angle),
          ...node,
        });
      });

      // Render edges
      const edgesGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      edgesGroup.setAttribute('class', 'edges');
      edges.forEach(edge => {
        const source = nodePositions.get(edge.source);
        const target = nodePositions.get(edge.target);

        if (source && target) {
          const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
          line.setAttribute('x1', source.x);
          line.setAttribute('y1', source.y);
          line.setAttribute('x2', target.x);
          line.setAttribute('y2', target.y);

          const confidence = edge.confidence || 0.5;
          const color = confidence > 0.8 ? '#4CAF50' : confidence > 0.5 ? '#FF9800' : '#f44336';
          line.setAttribute('stroke', color);
          line.setAttribute('stroke-width', Math.max(1, confidence * 3));
          line.setAttribute('opacity', '0.6');
          edgesGroup.appendChild(line);
        }
      });
      svg.appendChild(edgesGroup);

      // Render nodes
      const nodesGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      nodesGroup.setAttribute('class', 'nodes');
      nodePositions.forEach((node, nodeId) => {
        // Node circle
        const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        circle.setAttribute('cx', node.x);
        circle.setAttribute('cy', node.y);
        circle.setAttribute('r', '20');

        const colors = {
          protein: '#4CAF50',
          enzyme: '#2196F3',
          receptor: '#FF9800',
          transcription_factor: '#9C27B0',
          gene: '#E91E63',
          default: '#607D8B',
        };
        circle.setAttribute('fill', colors[node.type] || colors.default);
        circle.setAttribute('stroke', '#333');
        circle.setAttribute('stroke-width', '2');
        circle.style.cursor = 'pointer';

        // Hover effect
        circle.addEventListener('mouseenter', () => {
          circle.setAttribute('r', '25');
          circle.setAttribute('stroke-width', '3');
        });
        circle.addEventListener('mouseleave', () => {
          circle.setAttribute('r', '20');
          circle.setAttribute('stroke-width', '2');
        });

        nodesGroup.appendChild(circle);

        // Node label
        const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        text.setAttribute('x', node.x);
        text.setAttribute('y', node.y - 28);
        text.setAttribute('text-anchor', 'middle');
        text.setAttribute('font-size', '12');
        text.setAttribute('font-weight', 'bold');
        text.setAttribute('fill', '#333');
        text.textContent = (node.name || nodeId).substring(0, 20);
        nodesGroup.appendChild(text);
      });
      svg.appendChild(nodesGroup);

      // Add info panel
      const info = document.createElement('div');
      info.style.cssText = `
                position: absolute;
                top: 10px;
                left: 10px;
                background: rgba(255, 255, 255, 0.95);
                padding: 12px 16px;
                border-radius: 6px;
                font-size: 13px;
                font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
                box-shadow: 0 2px 8px rgba(0,0,0,0.15);
            `;
      info.innerHTML = `
                <strong style="color: #667eea;">🔬 ${pluginName}</strong><br>
                <span style="color: #666;">Nodes: ${nodes.length} | Edges: ${edges.length}</span>
            `;
      container.appendChild(info);

      // Add legend
      const legend = document.createElement('div');
      legend.style.cssText = `
                position: absolute;
                bottom: 10px;
                right: 10px;
                background: rgba(255, 255, 255, 0.95);
                padding: 10px 14px;
                border-radius: 6px;
                font-size: 11px;
                font-family: -apple-system, BlinkMacSystemFont, sans-serif;
                box-shadow: 0 2px 8px rgba(0,0,0,0.15);
            `;
      legend.innerHTML = `
                <div style="font-weight: bold; margin-bottom: 6px;">Node Types</div>
                <div><span style="display: inline-block; width: 12px; height: 12px; background: #4CAF50; border-radius: 50%; margin-right: 6px;"></span>Protein</div>
                <div><span style="display: inline-block; width: 12px; height: 12px; background: #2196F3; border-radius: 50%; margin-right: 6px;"></span>Enzyme</div>
                <div><span style="display: inline-block; width: 12px; height: 12px; background: #FF9800; border-radius: 50%; margin-right: 6px;"></span>Receptor</div>
            `;
      container.appendChild(legend);

      console.log(`✅ Visualization rendered: ${nodes.length} nodes, ${edges.length} edges`);

      return container;
    };
  }

  /**
   * Normalize marketplace plugin manifests before registering with PluginManagerV2.
   * Visualization plugin code is not executed in the renderer after security hardening,
   * so manifests need a trusted fallback renderer function for metadata-only installs.
   * @param {string} pluginId
   * @param {Object} manifest
   * @param {Object} pluginInfo
   * @returns {Object}
   */
  preparePluginDefinitionForRegistration(pluginId, manifest = {}, pluginInfo = {}) {
    const definition = {
      ...manifest,
    };

    if (definition.execution === 'data') return definition;
    if (definition.type !== 'visualization' && pluginInfo.type !== 'visualization') {
      return definition;
    }

    definition.type = 'visualization';
    definition.supportedDataTypes = this.resolveVisualizationDataTypes(definition, pluginInfo);

    let renderer =
      typeof definition.executor === 'function'
        ? definition.executor
        : typeof definition.renderNetwork === 'function'
          ? definition.renderNetwork
          : typeof definition.visualize === 'function'
            ? definition.visualize
            : null;

    if (!renderer) {
      renderer = this.createDefaultVisualizationRenderer(pluginId, definition.name || pluginInfo.name || pluginId);
      console.log(`🎨 Added trusted fallback visualization renderer for plugin: ${pluginId}`);
    }

    if (typeof definition.executor !== 'function') {
      definition.executor = renderer;
    }
    if (typeof definition.renderNetwork !== 'function') {
      definition.renderNetwork = renderer;
    }
    if (typeof definition.visualize !== 'function') {
      definition.visualize = renderer;
    }

    return definition;
  }

  /**
   * Resolve supported data types from top-level metadata or contribution metadata.
   * @param {Object} manifest
   * @param {Object} pluginInfo
   * @returns {string[]}
   */
  resolveVisualizationDataTypes(manifest = {}, pluginInfo = {}) {
    if (Array.isArray(manifest.supportedDataTypes) && manifest.supportedDataTypes.length > 0) {
      return manifest.supportedDataTypes;
    }

    if (Array.isArray(pluginInfo.supportedDataTypes) && pluginInfo.supportedDataTypes.length > 0) {
      return pluginInfo.supportedDataTypes;
    }

    const contributionTypes = [];
    const visualizations = manifest.contributes?.visualizations || pluginInfo.contributes?.visualizations || {};
    for (const visualization of Object.values(visualizations)) {
      if (Array.isArray(visualization.supportedDataTypes)) {
        contributionTypes.push(...visualization.supportedDataTypes);
      }
    }

    return contributionTypes.length > 0 ? [...new Set(contributionTypes)] : ['generic'];
  }

  /**
   * Search plugins across all marketplace sources
   */
  async searchPlugins(query, filters = {}) {
    const searchKey = JSON.stringify({ query, filters });

    // Check cache first
    if (this.searchCache.has(searchKey)) {
      const cached = this.searchCache.get(searchKey);
      if (Date.now() - cached.timestamp < this.options.cacheTimeout) {
        this.stats.totalSearches++;
        const cacheAge = Math.round((Date.now() - cached.timestamp) / 1000);
        console.log(`📦 Returning ${cached.results.length} cached plugins (cached ${cacheAge}s ago)`);
        return cached.results;
      } else {
        console.log('⏰ Cache expired, fetching fresh data from server');
        this.searchCache.delete(searchKey);
      }
    }

    try {
      console.log(`🔍 Searching plugins: "${query}"`);
      console.log(`📊 Marketplace sources available: ${this.marketplaceSources.size}`);
      console.log(
        `📋 Sources:`,
        Array.from(this.marketplaceSources.entries()).map(([id, src]) => ({
          id,
          url: src.url,
          enabled: src.enabled,
        }))
      );

      const searchPromises = [];
      const searchedSourceIds = [];

      // Search across all enabled sources
      for (const [sourceId, source] of this.marketplaceSources) {
        if (source.enabled) {
          console.log(`✅ Adding search for source: ${sourceId} (${source.url})`);
          searchedSourceIds.push(sourceId);
          searchPromises.push(this.searchInSource(sourceId, query, filters));
        } else {
          console.log(`⏭️ Skipping disabled source: ${sourceId}`);
        }
      }

      const sourceResults = await Promise.allSettled(searchPromises);

      // Combine and deduplicate results
      const allResults = new Map();

      sourceResults.forEach((result, index) => {
        if (result.status === 'fulfilled') {
          const sourceId = searchedSourceIds[index];
          const source = this.marketplaceSources.get(sourceId);

          result.value.forEach(plugin => {
            const existingPlugin = allResults.get(plugin.id);

            if (!existingPlugin || source.priority < existingPlugin.source.priority) {
              allResults.set(plugin.id, {
                ...plugin,
                source: { id: sourceId, ...source },
              });
            }
          });
        }
      });

      // Apply filters and sorting
      let results = Array.from(allResults.values());
      results = this.applySearchFilters(results, filters);
      results = this.sortSearchResults(results, query);

      // Cache results
      this.searchCache.set(searchKey, {
        results,
        timestamp: Date.now(),
      });

      this.stats.totalSearches++;
      this.emitEvent('plugins-searched', { query, resultCount: results.length });

      console.log(`✅ Found ${results.length} plugins for "${query}"`);
      return results;
    } catch (error) {
      console.error('❌ Plugin search failed:', error);
      throw error;
    }
  }

  /**
   * Search plugins in a specific source
   */
  async searchInSource(sourceId, query, filters) {
    const source = this.marketplaceSources.get(sourceId);

    if (source.url.startsWith('file://')) {
      return this.searchLocalSource(source, query, filters);
    } else {
      return this.searchRemoteSource(source, query, filters);
    }
  }

  /**
   * Search in remote marketplace
   */
  async searchRemoteSource(source, query, filters) {
    try {
      console.log(`🌐 Calling marketplace API: ${source.url}/plugins`);
      return this.callRealMarketplaceAPI(source, query, filters);
    } catch (error) {
      console.error(`❌ Failed to search in source ${source.id}:`, error);
      source.errorCount++;
      return [];
    }
  }

  /**
   * Call real marketplace API
   */
  async callRealMarketplaceAPI(source, query, filters) {
    this.sourceBinding(source);
    try {
      // Build query parameters
      const params = new URLSearchParams();
      if (query) params.append('query', query);
      if (filters.category) params.append('category', filters.category);
      if (filters.type) params.append('type', filters.type);
      if (filters.author) params.append('author', filters.author);
      if (filters.tags) {
        const tags = Array.isArray(filters.tags) ? filters.tags : [filters.tags];
        tags.forEach(tag => params.append('tags', tag));
      }
      params.append('limit', '50');
      params.append('offset', '0');

      const url = `${source.url}/plugins?${params.toString()}`;
      console.log(`📡 Fetching: ${url}`);

      const response = await fetch(url, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent': 'GenomeExplorer/2.0.0',
        },
        redirect: 'error',
        signal: AbortSignal.timeout(10000), // 10 second timeout
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }

      const data = await response.json();

      console.log(`📡 API Response:`, {
        success: data.success,
        pluginCount: data.data?.plugins?.length || 0,
        hasData: !!data.data,
        hasPagination: !!data.data?.pagination,
      });

      if (!data.success) {
        throw new Error(data.message || 'API returned error');
      }

      console.log(`✅ Real API returned ${data.data.plugins.length} plugins from ${source.id}`);

      // Transform API response to match internal format
      return data.data.plugins
        .map(entry => this.selectRelease(entry))
        .map(plugin => ({
          ...plugin,
          source: source.id,
          // Ensure required fields exist
          tags: plugin.tags || [],
          dependencies: plugin.dependencies || [],
          rating: plugin.rating || 0,
          downloads: plugin.downloads || 0,
        }));
    } catch (error) {
      console.error(`❌ Real API call failed for ${source.id}:`, error);
      throw error;
    }
  }

  /**
   * Apply search filters to results
   */
  applySearchFilters(results, filters) {
    let filtered = results;

    // Apply category filter (treat 'all' as no filter)
    if (filters.category && filters.category !== 'all') {
      filtered = filtered.filter(plugin => plugin.category === filters.category);
    }

    // Apply type filter (treat 'all' as no filter)
    if (filters.type && filters.type !== 'all') {
      filtered = filtered.filter(plugin => plugin.type === filters.type);
    }

    if (filters.author) {
      filtered = filtered.filter(plugin => plugin.author.toLowerCase().includes(filters.author.toLowerCase()));
    }

    if (filters.minRating) {
      filtered = filtered.filter(plugin => plugin.rating >= filters.minRating);
    }

    if (filters.tags) {
      const requiredTags = Array.isArray(filters.tags) ? filters.tags : [filters.tags];
      filtered = filtered.filter(plugin =>
        requiredTags.some(tag => plugin.tags.some(pluginTag => pluginTag.toLowerCase().includes(tag.toLowerCase())))
      );
    }

    return filtered;
  }

  /**
   * Sort search results by relevance
   */
  sortSearchResults(results, query) {
    const queryLower = query.toLowerCase();

    return results.sort((a, b) => {
      // Calculate relevance scores
      let scoreA = 0;
      let scoreB = 0;

      // Exact name match gets highest score
      if (a.name.toLowerCase() === queryLower) scoreA += 100;
      if (b.name.toLowerCase() === queryLower) scoreB += 100;

      // Name starts with query
      if (a.name.toLowerCase().startsWith(queryLower)) scoreA += 50;
      if (b.name.toLowerCase().startsWith(queryLower)) scoreB += 50;

      // Name contains query
      if (a.name.toLowerCase().includes(queryLower)) scoreA += 25;
      if (b.name.toLowerCase().includes(queryLower)) scoreB += 25;

      // Description contains query
      if (a.description.toLowerCase().includes(queryLower)) scoreA += 10;
      if (b.description.toLowerCase().includes(queryLower)) scoreB += 10;

      // Tag matches
      const aTagMatches = a.tags.filter(tag => tag.toLowerCase().includes(queryLower)).length;
      const bTagMatches = b.tags.filter(tag => tag.toLowerCase().includes(queryLower)).length;
      scoreA += aTagMatches * 5;
      scoreB += bTagMatches * 5;

      // Secondary sorting by popularity
      if (scoreA === scoreB) {
        // Sort by rating and downloads
        const aPopularity = (a.rating || 0) * 0.2 + Math.log(a.downloads || 1) * 0.1;
        const bPopularity = (b.rating || 0) * 0.2 + Math.log(b.downloads || 1) * 0.1;
        return bPopularity - aPopularity;
      }

      return scoreB - scoreA;
    });
  }

  /**
   * Install plugin with dependency resolution
   */
  async installPlugin(pluginId, options = {}) {
    this.activeInstalls ||= new Set();
    if (this.activeInstalls.size) throw new Error('Plugin install already in progress');
    this.activeInstalls.add(pluginId);
    try {
      const plugin = options.plugin || (await this.findPlugin(pluginId));
      if (!plugin || plugin.id !== pluginId) throw new Error('Plugin catalog identity mismatch');
      const binding = this.catalogBinding(plugin);
      const installed = this.installedPlugins.get(pluginId);
      if (installed) {
        if (installed.source !== binding.source.id || installed.sourceUrl !== binding.source.url) {
          throw new Error('Installed plugin belongs to another or unverified source');
        }
        if (
          installed.version === plugin.version &&
          installed.packageSha256 === binding.packageSha256 &&
          installed.archiveSha256 === binding.archiveSha256
        ) {
          await this.verifyInstalledPackage(installed);
          if (this.pluginManager.getPlugin(pluginId)) return { success: true, action: 'already-installed' };
          throw new Error('Verified disk package is not registered; restart or repair before installation');
        }
        if (!options.force || !options.requireDisk) {
          throw new Error('Use the verified update workflow before replacing an installed package');
        }
        if (this.compareVersions(plugin.version, installed.version) <= 0) {
          throw new Error('Catalog version is not a newer immutable release');
        }
        await this.verifyInstalledPackage(installed);
      }
      const installPlan = await this.dependencyResolver.createInstallPlan(plugin);
      const preparedDownloads = new Map();
      const reusable = new Set();
      for (const entry of installPlan.plugins) {
        const bound = this.catalogBinding(entry);
        if (bound.source.id !== binding.source.id || bound.source.url !== binding.source.url) {
          throw new Error('Dependency source mismatch');
        }
        const previous = this.installedPlugins.get(entry.id);
        if (entry.isDependency && previous) {
          if (
            previous.source !== bound.source.id ||
            previous.sourceUrl !== bound.source.url ||
            previous.version !== entry.version ||
            previous.packageSha256 !== bound.packageSha256 ||
            previous.archiveSha256 !== bound.archiveSha256
          ) {
            throw new Error('Existing dependency conflicts with verified catalog identity');
          }
          await this.verifyInstalledPackage(previous);
          if (!this.pluginManager.getPlugin(entry.id)) throw new Error('Dependency is not registered');
          reusable.add(entry.id);
          continue;
        }
        if (this.pluginManager.getPlugin(entry.id) && !previous) {
          throw new Error('Plugin ID is already registered outside Marketplace');
        }
        const download = await this.downloadPlugin(entry);
        if (!window.electronAPI?.inspectPluginPackage) throw new Error('Plugin package inspection is unavailable');
        const inspected = await window.electronAPI.inspectPluginPackage({
          pluginId: entry.id,
          version: entry.version,
          data: this.serializePackageData(download),
          manifest: download.manifest,
        });
        if (
          !inspected?.success ||
          inspected.evidence?.sha256 !== bound.packageSha256 ||
          inspected.evidence?.manifest?.id !== entry.id ||
          inspected.evidence?.manifest?.version !== entry.version
        ) {
          throw new Error(inspected?.error || 'Downloaded package differs from verified catalog');
        }
        if (
          this.dependencyFingerprint(entry.dependencies) !==
            this.dependencyFingerprint(inspected.evidence.manifest.dependencies) ||
          (entry.type && inspected.evidence.manifest.type !== entry.type)
        ) {
          throw new Error('Package manifest differs from catalog dependency/type metadata');
        }
        if (
          entry.permissions &&
          JSON.stringify(entry.permissions) !== JSON.stringify(inspected.evidence.manifest.permissions || [])
        ) {
          throw new Error('Declared permissions changed since review');
        }
        entry.packageEvidence = inspected.evidence;
        download.manifest = inspected.evidence.manifest;
        download.packageSha256 = inspected.evidence.sha256;
        download.expectedInstalledSha256 = previous?.installedSha256 ?? null;
        preparedDownloads.set(entry.id, download);
      }
      // Optional static policy checks are independent of mandatory identity verification.
      if (this.options.enableSecurityValidation) {
        await this.securityValidator.validateInstallPlan({
          ...installPlan,
          plugins: installPlan.plugins.filter(p => !reusable.has(p.id)),
        });
      }
      if (
        options.reviewPlan &&
        !options.reviewPlan(
          installPlan.plugins
            .filter(entry => !reusable.has(entry.id))
            .map(entry => ({
              id: entry.id,
              version: entry.version,
              permissions: entry.packageEvidence.manifest.permissions || [],
            }))
        )
      ) {
        throw new Error('Installation cancelled');
      }
      const results = await this.executeInstallPlan(installPlan, preparedDownloads, reusable);
      if (results.some(result => !result.success)) {
        const error = new Error('Plugin installation did not complete; review per-package receipts');
        error.results = results;
        throw error;
      }
      this.stats.totalInstalls++;
      this.emitEvent('plugin-installed', { pluginId, results });
      return { success: true, results };
    } catch (error) {
      this.stats.failedInstalls++;
      this.emitEvent('plugin-install-failed', { pluginId, error: error.message, results: error.results || [] });
      throw error;
    } finally {
      this.activeInstalls.delete(pluginId);
    }
  }

  async installManualPackage(download) {
    const pluginId = download?.pluginId;
    if (
      typeof pluginId !== 'string' ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(pluginId) ||
      !this.validDigest(download?.packageSha256)
    ) {
      throw new Error('A reviewed manual package identity and digest are required');
    }
    this.activeInstalls ||= new Set();
    if (this.activeInstalls.size) throw new Error('Plugin install already in progress');
    this.activeInstalls.add(pluginId);
    try {
      if (this.installedPlugins.has(pluginId) || this.pluginManager.getPlugin(pluginId)) {
        throw new Error('Manual install cannot replace an existing package');
      }
      if (!window.electronAPI?.inspectPluginPackage) throw new Error('Plugin package inspection is unavailable');
      const inspected = await window.electronAPI.inspectPluginPackage({
        pluginId,
        version: download.version,
        data: this.serializePackageData(download),
        manifest: download.manifest,
      });
      if (
        !inspected?.success ||
        inspected.evidence?.sha256 !== download.packageSha256 ||
        inspected.evidence.manifest?.id !== pluginId ||
        inspected.evidence.manifest?.version !== download.version
      ) {
        throw new Error(inspected?.error || 'Manual package inspection failed');
      }
      if (this.dependencyFingerprint(inspected.evidence.manifest.dependencies) !== '[]') {
        throw new Error('Manual packages with dependencies require a separately verified dependency workflow');
      }
      if (this.options?.enableSecurityValidation) {
        await this.securityValidator.validateInstallPlan({
          plugins: [
            { id: pluginId, version: download.version, source: { id: 'manual' }, packageEvidence: inspected.evidence },
          ],
        });
      }
      const receipt = await this.installDownloadedPlugin({
        ...download,
        manifest: inspected.evidence.manifest,
        packageSha256: inspected.evidence.sha256,
        expectedInstalledSha256: null,
      });
      await this.registerInstalledPlugin(
        {
          id: pluginId,
          version: download.version,
          source: { id: 'manual', url: null },
          dependencies: receipt.manifest.dependencies || [],
        },
        receipt
      );
      return receipt;
    } finally {
      this.activeInstalls.delete(pluginId);
    }
  }

  /**
   * Find plugin by ID across all sources
   */
  async findPlugin(pluginId, binding = null) {
    if (binding) {
      const source = this.sourceBinding(binding);
      return this.findPluginInSource(source.id, pluginId);
    }
    const enabled = Array.from(this.marketplaceSources.values()).filter(source => source.enabled);
    if (enabled.length > 1) throw new Error('Multiple marketplace sources enabled; select an explicit source');
    const matches = [];
    for (const [sourceId, source] of this.marketplaceSources) {
      if (!source.enabled) continue;
      const plugin = await this.findPluginInSource(sourceId, pluginId);
      if (plugin) matches.push(plugin);
    }
    if (matches.length > 1) {
      throw new Error('Plugin ID is ambiguous across marketplace sources; select an explicit source');
    }
    return matches[0] || null;
  }

  /**
   * Find plugin in specific source
   */
  async findPluginInSource(sourceId, pluginId) {
    const source = this.marketplaceSources.get(sourceId);
    this.sourceBinding(source);
    await this.syncSourcesToMain();
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(pluginId)) throw new Error('Invalid plugin ID');

    if (source.url.startsWith('file://')) {
      // Local source search
      return this.findPluginInLocalSource(source, pluginId);
    } else {
      // Remote source search
      return this.findPluginInRemoteSource(source, pluginId);
    }
  }

  /**
   * Find plugin in local source
   */
  async findPluginInLocalSource(source, pluginId) {
    try {
      // For browser environment, we can't access file system directly
      // This would need to be implemented via IPC in Electron
      console.warn('Local plugin source not fully implemented - requires IPC bridge');
      return null;
    } catch (error) {
      console.error(`Failed to read local plugin ${pluginId}:`, error);
      return null;
    }
  }

  /**
   * Find plugin in remote source
   */
  async findPluginInRemoteSource(source, pluginId) {
    try {
      // Try direct endpoint first if available
      const directUrl = `${source.url}/plugins/${pluginId}`;
      try {
        const directResp = await fetch(directUrl, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          redirect: 'error',
          signal: AbortSignal.timeout(8000),
        });
        if (directResp.ok) {
          const directData = await directResp.json();
          // Handle wrapped response {success, data: {plugin}}
          const plugin = this.selectRelease(
            directData.data?.plugin || directData.data || directData.plugin || directData
          );
          if (plugin && plugin.id === pluginId) {
            plugin.downloadUrl = plugin.downloadUrl || `${source.url}/plugins/${plugin.id}/${plugin.version}/download`;
            plugin.source = source;
            return plugin;
          }
        }
      } catch (e) {
        // Continue to list fallback
      }

      // Fallback: query the plugin list and filter by id
      const listUrl = `${source.url}/plugins`;
      const response = await fetch(listUrl, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }

      const responseData = await response.json();

      // Unwrap server response: {success: true, data: {plugins: [...]}}
      const data = responseData.data || responseData;

      // Handle both array and object response shapes from server
      let plugin = null;
      if (Array.isArray(data)) {
        // Direct array format
        plugin = data.find(p => p && p.id === pluginId) || null;
      } else if (Array.isArray(data.plugins)) {
        // Array nested in plugins property (current server format)
        plugin = data.plugins.find(p => p && p.id === pluginId) || null;
      } else if (data.plugins && typeof data.plugins === 'object') {
        // Object mapping format
        plugin = data.plugins[pluginId] || null;
      }

      if (!plugin) {
        console.log(`Plugin ${pluginId} not found in response:`, data);
        return null;
      }

      plugin = this.selectRelease(plugin);
      // Ensure download URL exists
      plugin.downloadUrl = plugin.downloadUrl || `${source.url}/plugins/${plugin.id}/${plugin.version}/download`;
      plugin.source = source;

      return plugin;
    } catch (error) {
      console.warn(`Failed to find plugin ${pluginId} in source ${source.id}:`, error);
      return null;
    }
  }

  /**
   * Execute install plan
   */
  async executeInstallPlan(installPlan, preparedDownloads = new Map(), reusable = new Set()) {
    const results = [];
    for (const plugin of installPlan.plugins) {
      if (reusable.has(plugin.id)) {
        results.push({ pluginId: plugin.id, success: true, action: 'already-verified' });
        continue;
      }
      let receipt;
      try {
        const download = preparedDownloads.get(plugin.id);
        if (!download) throw new Error('Package was not inspected before installation');
        receipt = await this.installDownloadedPlugin(download);
        await this.registerInstalledPlugin(plugin, receipt);
        results.push({
          pluginId: plugin.id,
          success: true,
          action: 'installed',
          packageSha256: receipt.packageSha256,
          installedSha256: receipt.installedSha256,
        });
      } catch (error) {
        if (receipt && this.pluginManager.getPlugin(plugin.id)) {
          await this.pluginManager.uninstallPlugin(plugin.id, { keepFiles: true, notify: false });
        }
        results.push({ pluginId: plugin.id, success: false, error: error.message });
        // A failed dependency/root stops the remaining plan. Already verified
        // receipts remain truthful, not represented as a transaction rollback.
        break;
      }
    }
    return results;
  }

  /**
   * Download plugin from marketplace
   */
  serializePackageData(download) {
    const data = download.data;
    if (data instanceof ArrayBuffer) return Array.from(new Uint8Array(data));
    if (ArrayBuffer.isView(data)) return Array.from(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    return data;
  }

  async downloadPlugin(plugin) {
    const binding = this.catalogBinding(plugin);
    const response = await fetch(binding.downloadUrl, {
      method: 'GET',
      headers: { Accept: 'application/zip, application/octet-stream' },
      redirect: 'error',
      signal: AbortSignal.timeout(60000),
    });
    if (!response.ok) throw new Error('Plugin download failed: HTTP ' + response.status);
    if (response.headers.get('content-type')?.includes('application/json')) {
      throw new Error('Published archive required; JSON fallback is unverified');
    }
    const maximum = 32 * 1024 * 1024;
    const declared = response.headers.get('content-length');
    if (declared && (!/^\d+$/.test(declared) || Number(declared) > maximum)) {
      await response.body?.cancel();
      throw new Error('Plugin archive exceeds download limit');
    }
    if (!response.body) throw new Error('Published archive unavailable');
    const reader = response.body.getReader();
    const chunks = [];
    let length = 0;
    try {
      for (;;) {
        const next = await reader.read();
        if (next.done) break;
        length += next.value.byteLength;
        if (length > maximum) throw new Error('Plugin archive exceeds download limit');
        chunks.push(next.value);
      }
    } catch (error) {
      await reader.cancel().catch(() => {});
      throw error;
    } finally {
      reader.releaseLock();
    }
    if (!length) throw new Error('Published archive is empty');
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), v =>
      v.toString(16).padStart(2, '0')
    ).join('');
    if (digest !== binding.archiveSha256) throw new Error('Downloaded archive digest mismatch');
    // Main inspection must derive the actual manifest from the archive.
    return {
      pluginId: plugin.id,
      version: plugin.version,
      data: bytes.buffer,
      manifest: { id: plugin.id, version: plugin.version },
      archiveSha256: digest,
    };
  }

  /**
   * Install downloaded plugin
   */
  async installDownloadedPlugin(download) {
    if (
      !window.electronAPI?.writePluginFiles ||
      !window.electronAPI?.loadPluginFromDisk ||
      !this.validDigest(download.packageSha256)
    ) {
      throw new Error('Verified disk installation is required');
    }
    this.checkCompatibility(download.manifest);
    if (this.installedPlugins?.get(download.pluginId)?.pinned) throw new Error('Unpin this version before updating');
    const prior = this.installedPlugins?.get(download.pluginId);
    if (this.pluginManager.getPlugin(download.pluginId) && !prior) {
      throw new Error('Plugin ID is registered outside Marketplace');
    }
    if (
      prior &&
      (!this.validDigest(download.expectedInstalledSha256) ||
        download.expectedInstalledSha256 !== prior.installedSha256)
    ) {
      throw new Error('Existing plugin must be replaced through the verified update workflow');
    }
    // Check registration structure before making a durable change.
    this.pluginManager.validatePluginDefinition?.(
      this.preparePluginDefinitionForRegistration(download.pluginId, {
        ...download.manifest,
        codeExecutionBlocked: true,
      })
    );
    const installPath = this.pluginManager.pathResolver.getInstallPath(download.pluginId);
    const receipt = await window.electronAPI.writePluginFiles({
      pluginId: download.pluginId,
      installPath,
      data: this.serializePackageData(download),
      manifest: download.manifest,
      packageSha256: download.packageSha256,
      expectedInstalledSha256: download.expectedInstalledSha256 ?? null,
    });
    if (
      !receipt?.success ||
      receipt.packageSha256 !== download.packageSha256 ||
      !this.validDigest(receipt.installedSha256)
    ) {
      if (receipt?.success && prior) {
        prior.verificationStatus = 'verification-failed';
        if (this.pluginManager.getPlugin(download.pluginId)) {
          await this.pluginManager.uninstallPlugin(download.pluginId, { keepFiles: true, notify: false });
        }
      }
      throw new Error(receipt?.error || 'Disk installation receipt could not be verified');
    }
    // The install transaction receipt attests content digests; re-read the
    // actual installed package for its authoritative manifest before registration.
    let disk;
    try {
      disk = await this.verifyInstalledPackage({
        id: download.pluginId,
        version: download.version,
        packageSha256: receipt.packageSha256,
        installedSha256: receipt.installedSha256,
      });
    } catch (error) {
      if (prior) prior.verificationStatus = 'verification-failed';
      if (this.pluginManager.getPlugin(download.pluginId)) {
        await this.pluginManager.uninstallPlugin(download.pluginId, { keepFiles: true, notify: false });
      }
      throw new Error('Package bytes written but disk verification failed: ' + error.message);
    }
    try {
      if (this.pluginManager.getPlugin(download.pluginId)) {
        await this.pluginManager.uninstallPlugin(download.pluginId, { keepFiles: true, notify: false });
      }
      const definition = this.preparePluginDefinitionForRegistration(download.pluginId, {
        ...disk.manifest,
        codeExecutionBlocked: true,
      });
      await this.pluginManager.registerPlugin(download.pluginId, definition);
      if (!this.pluginManager.getPlugin(download.pluginId)) throw new Error('Registration could not be verified');
    } catch (error) {
      if (this.pluginManager.getPlugin(download.pluginId)) {
        await this.pluginManager.uninstallPlugin(download.pluginId, { keepFiles: true, notify: false });
      }
      if (prior) prior.verificationStatus = 'verification-failed';
      throw new Error('Package bytes written but registration failed: ' + error.message);
    }
    return {
      ...receipt,
      manifest: disk.manifest,
      success: true,
      installedAt: new Date(),
      installPath,
      archiveSha256: download.archiveSha256 || null,
    };
  }

  /**
   * Register installed plugin with complete manifest data
   */
  async registerInstalledPlugin(plugin, receipt) {
    const manual = plugin.source?.id === 'manual';
    const binding = manual ? { source: { id: 'manual', url: null } } : this.catalogBinding(plugin);
    if (
      !receipt?.success ||
      receipt.manifest?.id !== plugin.id ||
      receipt.manifest?.version !== plugin.version ||
      !this.validDigest(receipt.packageSha256) ||
      !this.validDigest(receipt.installedSha256) ||
      (!manual && (receipt.packageSha256 !== binding.packageSha256 || receipt.archiveSha256 !== binding.archiveSha256))
    ) {
      throw new Error('Cannot publish an unverified installation receipt');
    }
    const manifest = this.createPersistentManifest({ ...receipt.manifest, codeExecutionBlocked: true });
    const installed = {
      id: plugin.id,
      version: plugin.version,
      source: binding.source.id,
      sourceUrl: binding.source.url,
      publisherId: manual ? null : plugin.publisherId || null,
      packageSha256: receipt.packageSha256,
      installedSha256: receipt.installedSha256,
      archiveSha256: receipt.archiveSha256 || null,
      installedAt: receipt.installedAt,
      presetsDisabled: Boolean(this.installedPlugins.get(plugin.id)?.presetsDisabled),
      dependencies: manifest.dependencies || [],
      autoUpdate: false,
      verificationStatus: 'verified',
      manifest,
    };
    this.installedPlugins.set(plugin.id, installed);
    try {
      await this.saveInstalledPluginsRegistry(plugin.id);
    } catch (error) {
      // Disk write occurred, but registry persistence did not. Do not report a
      // successful install or leave the runtime registration active.
      installed.verificationStatus = 'persistence-failed';
      if (this.pluginManager.getPlugin(plugin.id)) {
        await this.pluginManager.uninstallPlugin(plugin.id, { keepFiles: true, notify: false });
      }
      throw new Error('Package bytes written but registry persistence failed: ' + error.message);
    }
    return installed;
  }

  /**
   * Build a JSON-cloneable manifest for persistence.
   * Runtime visualization functions are reconstructed by preparePluginDefinitionForRegistration().
   * @param {Object} manifest
   * @returns {Object}
   */
  createPersistentManifest(manifest = {}) {
    const persistentManifest = {
      id: manifest.id,
      name: manifest.name,
      description: manifest.description,
      version: manifest.version,
      author: manifest.author,
      category: manifest.category,
      type: manifest.type,
      dependencies: manifest.dependencies || [],
      tags: manifest.tags || [],
      homepage: manifest.homepage,
      repository: manifest.repository,
      license: manifest.license,
      permissions: manifest.permissions || [],
      engines: manifest.engines || {},
      execution: manifest.execution || 'metadata',
    };

    if (manifest.schemaVersion !== undefined) {
      persistentManifest.schemaVersion = manifest.schemaVersion;
    }
    if (manifest.main) {
      persistentManifest.main = manifest.main;
    }
    if (manifest.keywords) {
      persistentManifest.keywords = manifest.keywords;
    }
    if (manifest.compatibility) {
      persistentManifest.compatibility = manifest.compatibility;
    }
    if (manifest.contributes) {
      persistentManifest.contributes = manifest.contributes;
    }
    if (manifest.codeExecutionBlocked) {
      persistentManifest.codeExecutionBlocked = true;
    }

    if (manifest.type === 'visualization') {
      persistentManifest.supportedDataTypes = manifest.supportedDataTypes || ['generic'];
    }

    if (manifest.type === 'function') {
      persistentManifest.functions = manifest.functions || {};
    }

    return this.toJsonCloneable(persistentManifest);
  }

  /**
   * Remove non-persistable values before data is sent through IPC or localStorage.
   * @param {Object} data
   * @returns {Object}
   */
  toJsonCloneable(data) {
    return JSON.parse(
      JSON.stringify(data, (key, value) => {
        if (typeof value === 'function' || typeof value === 'symbol' || typeof value === 'undefined') {
          return undefined;
        }
        return value;
      })
    );
  }

  // Serialize refreshes with commits so a late snapshot cannot replace newer state.
  refreshRegistry() {
    this.syncWork = Promise.resolve(this.syncWork)
      .then(async () => {
        await this.waitForInitialization();
        if (this.destroyed) return;
        await this.applySnapshot(await this.registry.snapshot());
      })
      .catch(error => console.warn('Plugin synchronization failed', error.message));
    return this.syncWork;
  }

  async applySnapshot(state, ownId) {
    if (state.revision <= this.snapshot.revision) return;
    const previous = this.snapshot.records;
    const changed = new Set();
    for (const id of new Set([...Object.keys(previous), ...Object.keys(state.records)])) {
      if (id === ownId) continue;
      if (previous[id] && state.records[id] && previous[id].installedSha256 === state.records[id].installedSha256) {
        const local = this.installedPlugins.get(id);
        if (local) Object.assign(local, this.preferences(state.records[id]));
        continue;
      }
      if (this.pluginManager.getPlugin(id)?.codeExecutionBlocked) {
        await this.pluginManager.uninstallPlugin(id, { keepFiles: true, notify: false });
      }
      this.installedPlugins.delete(id);
      if (Object.hasOwn(state.records, id)) {
        this.installedPlugins.set(id, { ...state.records[id] });
        changed.add(id);
      }
    }
    if (changed.size) await this.restoreInstalledPlugins(changed);
    this.snapshot = state;
    try {
      this.pluginManager.emitEvent('installations-changed', { revision: state.revision });
      window.pluginManagementUI?.refreshPluginLists?.();
    } catch (error) {
      console.warn('Plugin view refresh failed', error.message);
    }
  }

  preferences(record) {
    return { pinned: Boolean(record?.pinned), presetsDisabled: Boolean(record?.presetsDisabled) };
  }

  async setPreference(id, key, value) {
    const record = this.installedPlugins.get(id);
    if (!this.registry || !Object.hasOwn(this.preferences(record), key) || record?.verificationStatus !== 'verified') {
      throw new Error('Verified plugin installation required');
    }
    const change = {
      id,
      expected: record.installedSha256,
      expectedPreferences: this.preferences(record),
      record: { ...record, [key]: Boolean(value) },
    };
    const commit = Promise.resolve(this.syncWork).then(async () =>
      this.applySnapshot(await this.registry.commit(change))
    );
    this.syncWork = commit.catch(() => {});
    return commit;
  }

  async saveInstalledPluginsRegistry(id) {
    if (this.registry) {
      const change = {
        id,
        expected: this.snapshot.records[id]?.installedSha256 ?? null,
        expectedPreferences: this.preferences(this.snapshot.records[id]),
        record: this.installedPlugins.get(id) || null,
      };
      const commit = Promise.resolve(this.syncWork).then(async () => {
        const state = await this.registry.commit(change);
        await this.applySnapshot(state, id);
      });
      this.syncWork = commit.catch(() => {});
      await commit;
      return true;
    }
    if (!this.configManager?.setAndSaveImmediate) throw new Error('Durable plugin registry persistence is unavailable');
    const registryData = Object.fromEntries(this.installedPlugins);
    if (!(await this.configManager.setAndSaveImmediate('marketplace.installed', registryData))) {
      throw new Error('Failed to persist installed plugin registry');
    }
    return true;
  }

  async removeInstalledReceipt(pluginId) {
    const receipt = this.installedPlugins.get(pluginId);
    if (!receipt) return;
    this.installedPlugins.delete(pluginId);
    try {
      await this.saveInstalledPluginsRegistry(pluginId);
    } catch (error) {
      // Files are already removed. Retain an explicit repair record instead
      // of claiming that both disk and registry were successfully updated.
      this.installedPlugins.set(pluginId, { ...receipt, verificationStatus: 'removal-pending', autoUpdate: false });
      throw new Error('Package removed but registry cleanup failed: ' + error.message);
    }
  }

  /**
   * Compare version strings
   */
  compareVersions(version1, version2) {
    const utils =
      typeof module !== 'undefined' && module.exports ? require('./PluginVersionUtils') : window.PluginVersionUtils;
    return utils.compare(version1, version2);
  }

  /**
   * Setup event listeners
   */
  setupEventListeners() {
    // Plugin manager events
    if (this.pluginManager) {
      this.pluginManager.on('plugin-registered', data => {
        this.emitEvent('marketplace-plugin-registered', data);
      });

      this.pluginManager.on('plugin-uninstalled', data => {
        this.emitEvent('marketplace-plugin-uninstalled', data);
      });
    }
  }

  /**
   * Start background services
   */
  startBackgroundServices() {
    // Auto-update check every hour
    if (this.options.enableAutoUpdates) {
      this.updateCheckInterval = setInterval(() => {
        this.checkForUpdates().catch(error => console.warn('Update check failed', error.message));
      }, 3600000); // 1 hour
    }

    // Marketplace sync every 6 hours
    this.syncInterval = setInterval(() => {
      this.syncMarketplaceSources();
    }, 21600000); // 6 hours
  }

  /**
   * Check for plugin updates
   */
  async checkForUpdates() {
    const { availableUpdates } = await this.updateManager.checkForUpdates();
    if (availableUpdates.length) this.emitEvent('updates-available', { plugins: availableUpdates });
    return availableUpdates;
  }

  /**
   * Sync marketplace sources
   */
  async syncMarketplaceSources() {
    console.log('🔄 Syncing marketplace sources...');

    for (const [sourceId, source] of this.marketplaceSources) {
      if (source.enabled && !source.syncInProgress) {
        try {
          source.syncInProgress = true;
          await this.syncSource(sourceId);
          source.lastSync = Date.now();
          source.errorCount = 0;
        } catch (error) {
          console.error(`Failed to sync source ${sourceId}:`, error);
          source.errorCount++;
        } finally {
          source.syncInProgress = false;
        }
      }
    }
  }

  /**
   * Sync specific source - fetch latest plugin index
   */
  async syncSource(sourceId) {
    const source = this.marketplaceSources.get(sourceId);
    console.log(`🔄 Syncing source: ${source.name || sourceId}`);

    try {
      // Clear old cache for this source
      this.clearCacheForSource(sourceId);

      // Fetch latest plugin index from source
      const url = `${source.url}/plugins`;
      const response = await fetch(url, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent': 'GenomeExplorer/2.0.0',
        },
        signal: AbortSignal.timeout(15000), // 15 second timeout
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }

      const data = await response.json();
      const pluginList = data.data?.plugins || data.plugins || [];

      // Update source's plugin cache
      source.plugins.clear();
      pluginList.forEach(plugin => {
        source.plugins.set(plugin.id, plugin);
      });

      console.log(`✅ Source ${source.name || sourceId} synced successfully (${pluginList.length} plugins)`);
    } catch (error) {
      console.error(`❌ Failed to sync source ${sourceId}:`, error);
      throw error;
    }
  }

  /**
   * Clear cache for specific source
   */
  clearCacheForSource(sourceId) {
    // Clear relevant cache entries
    for (const [cacheKey, cacheEntry] of this.pluginCache) {
      if (cacheEntry.plugin.source?.id === sourceId) {
        this.pluginCache.delete(cacheKey);
      }
    }

    // Clear search cache (it may contain results from this source)
    this.searchCache.clear();
  }

  /**
   * Get marketplace statistics
   */
  getMarketplaceStats() {
    return {
      sources: {
        total: this.marketplaceSources.size,
        enabled: Array.from(this.marketplaceSources.values()).filter(s => s.enabled).length,
        syncing: Array.from(this.marketplaceSources.values()).filter(s => s.syncInProgress).length,
      },
      installed: {
        total: this.installedPlugins.size,
        autoUpdate: Array.from(this.installedPlugins.values()).filter(p => p.autoUpdate).length,
      },
      cache: {
        pluginCacheSize: this.pluginCache.size,
        searchCacheSize: this.searchCache.size,
      },
      stats: { ...this.stats },
    };
  }

  /**
   * Emit marketplace event
   */
  emitEvent(eventType, data) {
    const event = new CustomEvent('marketplace-event', {
      detail: { type: eventType, data, timestamp: Date.now() },
    });

    this.eventBus.dispatchEvent(event);

    // Also emit to window for backward compatibility
    if (typeof window !== 'undefined') {
      window.dispatchEvent(event);
    }

    console.log(`🔔 Marketplace event: ${eventType}`, data);
  }

  /**
   * Add event listener
   */
  on(eventType, callback) {
    this.eventBus.addEventListener('marketplace-event', event => {
      if (event.detail.type === eventType) {
        callback(event.detail.data);
      }
    });
  }

  /**
   * Cleanup and destroy
   */
  destroy() {
    console.log('🧹 Destroying PluginMarketplace...');

    this.destroyed = true;
    this.unsubscribeRegistry?.();
    if (this.onFocus) window.removeEventListener('focus', this.onFocus);
    // Clear timers
    clearInterval(this.updateCheckInterval);
    clearInterval(this.syncInterval);

    // Clear caches
    this.pluginCache.clear();
    this.searchCache.clear();

    // Clear registries
    this.marketplaceSources.clear();
    this.installedPlugins.clear();

    this.emitEvent('marketplace-destroyed', { timestamp: Date.now() });
    console.log('✅ PluginMarketplace destroyed');
  }
}

// Export for module systems
if (typeof module !== 'undefined' && module.exports) {
  module.exports = PluginMarketplace;
} else if (typeof window !== 'undefined') {
  window.PluginMarketplace = PluginMarketplace;
}

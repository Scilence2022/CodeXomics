/* eslint-disable no-unused-vars, camelcase, no-prototype-builtins */
// @ts-check
/**
 * ConfigManager - Comprehensive configuration management for the CodeXomics
 * Handles LLM settings, UI preferences, chat history, and app configurations
 */
const configExecutionSettings = typeof module !== 'undefined' && module.exports
  ? require('./chat/AgentExecutionSettings') : globalThis.window?.AgentExecutionSettings;

class ConfigManager {
  /**
   * Top-level sections that hold user preferences but have no config file of
   * their own. They travel together in `preferences` (preferences.json), so a
   * setting written with `set('<section>...')` survives a restart. Keep this
   * list to preferences: runtime state and per-genome data stay out.
   */
  static PREFERENCE_SECTIONS = Object.freeze([
    'workingDirectory',
    'search',
    'geneDetailSettings',
    'plasmidDisplay',
    'plasmidEnzymePrefs',
    'plasmidFigures',
    'tracks',
    'mcpSettings',
    'mcpGlobalSettings',
    'mcpServers',
    'mcpBridgeEnabled',
    'multiAgentSettings',
    'agentSystemSettings',
    'skills',
    'protocols',
    'externalTools',
    'pluginDirectory',
    'enablePluginSandbox',
    'enablePluginDebug',
    'literature',
    'blastTools',
  ]);

  // These permissions are decisions made on this installation. A settings
  // backup must not change them, including through legacy import formats.
  static LOCAL_SECURITY_FIELDS = Object.freeze([
    'disableAiSecurityRestrictions',
    'enablePluginSecurityValidation',
    'enablePluginSandboxMode',
    'blockUntrustedPluginSources',
  ]);

  static stripLocalPermissions(sections) {
    delete sections.enablePluginSandbox;
    if (sections.marketplace?.settings) delete sections.marketplace.settings.enableSecurityValidation;
    if (Object.hasOwn(sections, 'generalSettings')) {
      const settings = sections.generalSettings;
      if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
        throw new Error('Invalid general settings');
      }
      for (const key of ConfigManager.LOCAL_SECURITY_FIELDS) delete settings[key];
    }
  }

  constructor() {
    // Detect Electron environment first
    this.isElectron = this.detectElectron();
    this.isGenomeView = typeof window !== 'undefined' && new URLSearchParams(window.location?.search).get('workspaceView') === '1';

    this.isSettingsDocument = typeof window !== 'undefined' && new URLSearchParams(window.location?.search).has('settingsDocument');

    // Then get config path based on environment
    this.configPath = this.getConfigPath();
    this.config = this.getDefaultConfig();
    this.isInitialized = false;

    // Provide temporary debouncedSave function to prevent errors during initialization
    this.debouncedSave = this.debounce(() => {
      this.saveConfig();
    }, 1000);

    // Initialize asynchronously — store the promise so others can await it
    this._initPromise = this.initializeConfig()
      .then(() => {
        this.isInitialized = true;
        console.log('ConfigManager fully initialized');
      })
      .catch(error => {
        console.error('ConfigManager initialization failed:', error);
        this.isInitialized = true; // Mark as initialized even on error to prevent blocking
      });
  }

  /**
   * Wait until the ConfigManager has finished loading configuration.
   * Call this before reading settings to avoid race conditions.
   */
  async waitForInit() {
    await this._initPromise;
  }

  /**
   * Detect if running in Electron environment
   */
  detectElectron() {
    try {
      console.log('=== Electron Detection Debug ===');
      console.log('window:', typeof window);
      console.log('window.process:', typeof window?.process);
      console.log('window.process.type:', window?.process?.type);
      console.log('navigator.userAgent:', navigator?.userAgent);
      console.log('window.require:', typeof window?.require);
      console.log('window.electronAPI:', typeof window?.electronAPI);
      console.log('__dirname:', typeof __dirname);

      // Multiple ways to detect Electron
      const checks = {
        electronProcess: typeof window !== 'undefined' && window.process && window.process.type === 'renderer',
        userAgent:
          typeof navigator !== 'undefined' &&
          navigator.userAgent &&
          navigator.userAgent.toLowerCase().indexOf('electron') !== -1,
        requireFunction: typeof window !== 'undefined' && typeof window.require === 'function',
        dirname: typeof __dirname !== 'undefined',
      };

      console.log('Detection checks:', checks);

      const isElectron = checks.electronProcess || checks.userAgent || checks.requireFunction || checks.dirname;
      console.log('Final Electron detection result:', isElectron);
      console.log('===============================');

      return isElectron;
    } catch (error) {
      console.log('Electron detection error:', error);
      return false;
    }
  }

  /**
   * Config storage is owned by the main process in hardened Electron builds.
   * Concrete file paths are returned by config:load/config:save after IPC setup.
   */
  getConfigPath() {
    return null;
  }

  /**
   * Get default configuration structure
   */
  getDefaultConfig() {
    return {
      version: '1.0.0',
      llm: {
        providers: {
          openai: {
            name: 'OpenAI',
            apiKey: '',
            model: 'gpt-5.5',
            baseUrl: 'https://api.openai.com/v1',
            enabled: false,
            maxTokens: 4096,
            temperature: 0.7,
          },
          google: {
            name: 'Google',
            apiKey: '',
            model: 'gemini-3.5-flash',
            baseUrl: 'https://generativelanguage.googleapis.com',
            enabled: false,
            maxTokens: 4096,
            temperature: 0.7,
          },
          deepseek: {
            name: 'DeepSeek',
            apiKey: '',
            model: 'deepseek-v4-flash',
            baseUrl: 'https://api.deepseek.com/v1',
            enabled: false,
            maxTokens: 4096,
            temperature: 0.7,
          },
          siliconflow: {
            name: 'SiliconFlow',
            apiKey: '',
            model: 'Qwen/Qwen3.5-39B-A17B',
            baseUrl: 'https://api.siliconflow.cn/v1',
            enabled: false,
            maxTokens: 4096,
            temperature: 0.7,
          },
          openrouter: {
            name: 'OpenRouter',
            apiKey: '',
            model: 'openai/gpt-5.5',
            baseUrl: 'https://openrouter.ai/api/v1',
            enabled: false,
            maxTokens: 4096,
            temperature: 0.7,
          },
          minimax: {
            name: 'MiniMax (Global)',
            apiKey: '',
            model: 'MiniMax-M2.7',
            baseUrl: 'https://api.minimax.io/v1',
            enabled: false,
            maxTokens: 4096,
            temperature: 0.7,
          },
          minimax_cn: {
            name: 'MiniMax CN',
            apiKey: '',
            model: 'MiniMax-M2.7',
            baseUrl: 'https://api.minimaxi.com/v1',
            enabled: false,
            maxTokens: 4096,
            temperature: 0.7,
          },
          zhongkeyu: {
            name: 'Zhongkeyu',
            apiKey: '',
            model: 'gpt-5.6-sol',
            baseUrl: 'https://zhongkeyu.com/v1',
            enabled: false,
            maxTokens: 4096,
            temperature: 0.7,
          },
          moonshot: {
            name: 'Moonshot (Kimi)',
            apiKey: '',
            model: 'kimi-k2.5',
            baseUrl: 'https://api.moonshot.cn/v1',
            enabled: false,
            maxTokens: 4096,
            temperature: 0.7,
          },
          glm: {
            name: 'GLM (Zhipu)',
            apiKey: '',
            model: 'glm-4.6',
            baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
            enabled: false,
            maxTokens: 4096,
            temperature: 0.7,
          },
          qwen: {
            name: 'Qwen (DashScope)',
            apiKey: '',
            model: 'qwen3.5-plus',
            baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
            enabled: false,
            maxTokens: 4096,
            temperature: 0.7,
          },
          xai: {
            name: 'xAI (Grok)',
            apiKey: '',
            model: 'grok-4',
            baseUrl: 'https://api.x.ai/v1',
            enabled: false,
            maxTokens: 4096,
            temperature: 0.7,
          },
          mistral: {
            name: 'Mistral',
            apiKey: '',
            model: 'mistral-large-latest',
            baseUrl: 'https://api.mistral.ai/v1',
            enabled: false,
            maxTokens: 4096,
            temperature: 0.7,
          },
          groq: {
            name: 'Groq',
            apiKey: '',
            model: 'llama-3.3-70b-versatile',
            baseUrl: 'https://api.groq.com/openai/v1',
            enabled: false,
            maxTokens: 4096,
            temperature: 0.7,
          },
          together: {
            name: 'Together AI',
            apiKey: '',
            model: 'meta-llama/Llama-4-Maverick-17B-128E-Instruct-FP8',
            baseUrl: 'https://api.together.xyz/v1',
            enabled: false,
            maxTokens: 4096,
            temperature: 0.7,
          },
          doubao: {
            name: 'Doubao (Ark)',
            apiKey: '',
            model: 'doubao-seed-1-6-250615',
            baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
            enabled: false,
            maxTokens: 4096,
            temperature: 0.7,
          },
          fireworks: {
            name: 'Fireworks AI',
            apiKey: '',
            model: 'accounts/fireworks/models/deepseek-v3p1',
            baseUrl: 'https://api.fireworks.ai/inference/v1',
            enabled: false,
            maxTokens: 4096,
            temperature: 0.7,
          },
          perplexity: {
            name: 'Perplexity',
            apiKey: '',
            model: 'sonar-pro',
            baseUrl: 'https://api.perplexity.ai',
            enabled: false,
            maxTokens: 4096,
            temperature: 0.7,
          },
          nvidia: {
            name: 'NVIDIA NIM',
            apiKey: '',
            model: 'meta/llama-3.3-70b-instruct',
            baseUrl: 'https://integrate.api.nvidia.com/v1',
            enabled: false,
            maxTokens: 4096,
            temperature: 0.7,
          },
          local: {
            name: 'Custom Endpoint',
            apiKey: '',
            model: 'qwen3:8b',
            baseUrl: 'http://localhost:11434/v1',
            streamingSupport: true,
            enabled: false,
            // Local reasoning models spend a large share of the generation
            // budget on <think> blocks before the visible answer or tool call;
            // 4096 is frequently truncated mid-reasoning.
            maxTokens: 8192,
            temperature: 0.7,
          },
          custom: {
            name: 'Custom Provider',
            providerName: 'My Custom Provider',
            apiKey: '',
            model: '',
            baseUrl: '',
            apiFormat: 'openai',
            customHeaders: {},
            maxTokens: 4096,
            temperature: 0.7,
            streamingSupport: false,
            enabled: false,
          },
        },
        currentProvider: null,
        systemPrompt: '',
        conversationMemory: 10, // Number of messages to remember
        autoSave: true,
      },
      ui: {
        theme: 'default',
        fontSize: 14,
        fontFamily: 'Inter, sans-serif',
        sidebarVisible: false,
        sidebarVisibilityConfigured: false,
        sidebarWidth: 300,
        sequencePanelDock: 'bottom',
        sequencePanelWidth: null,
        sequenceToolbarIconsOnly: null,
        chatPanelVisible: false,
        chatPanelWidth: 350,
        // Genome rulers: 'full' | 'compact' | 'minimal' (see GenomeNavigationBar)
        rulerDisplayMode: 'compact',
        trackHeights: {
          genes: 200,
          gcContent: 100,
          customTracks: 150,
        },
        colorScheme: {
          primary: '#3b82f6',
          secondary: '#64748b',
          accent: '#10b981',
          background: '#ffffff',
          surface: '#f8fafc',
        },
        animations: true,
        autoSaveInterval: 30000, // 30 seconds
        confirmDeleteActions: true,
        // View-specific configurations
        viewSettings: {
          persistViewStates: true,
          maxStoredViews: 50,
          autoSaveViewStates: true,
          saveInterval: 5000, // 5 seconds
        },
      },
      // View states storage - each view has independent configuration
      views: {
        states: {},
        activeViewId: null,
        lastSessionViews: [],
        restoreViewsOnStartup: true,
      },
      chat: {
        history: [],
        promptHistory: [],
        maxHistoryLength: 1000,
        maxPromptHistoryLength: 200,
        autoExport: false,
        exportFormat: 'json',
        showTimestamps: true,
        copyButtonsEnabled: true,
        typingIndicator: true,
      },
      app: {
        recentFiles: [],
        maxRecentFiles: 10,
        defaultDirectory: '',
        autoBackup: true,
        backupInterval: 3600000, // 1 hour
        debugMode: false,
        telemetry: false,
        updateChannel: 'stable',
        language: 'en',
        shortcuts: {
          search: 'Ctrl+F',
          goto: 'Ctrl+G',
          export: 'Ctrl+E',
          chat: 'Ctrl+H',
          help: 'F1',
        },
      },
      blast: {
        customDatabases: {},
        settings: {
          version: '1.0',
          autoValidate: true,
          validateOnStartup: true,
          maxDatabaseAge: 86400000, // 24 hours in milliseconds
          backupEnabled: true,
          compressionEnabled: false,
        },
        metadata: {
          lastUpdated: null,
          totalDatabases: 0,
          lastValidation: null,
          migrationVersion: '1.0',
        },
      },
      marketplace: {
        sources: [
          { id: 'localhost', url: 'http://127.0.0.1:3001/api/v1', priority: 0, enabled: true },
          { id: 'official', url: 'https://plugins.genomeexplorer.org/api/v1', priority: 1, enabled: false },
          { id: 'community', url: 'https://community-plugins.genomeexplorer.org/api/v1', priority: 2, enabled: false },
        ],
        installed: {},
        settings: {
          autoUpdate: true,
          updateCheckInterval: 86400000, // 24 hours
          enableSecurityValidation: false,
          enableDependencyResolution: true,
        },
        metadata: {
          lastSync: null,
          totalInstalls: 0,
          lastUpdated: null,
        },
      },
      generalSettings: {
        themeMode: 'light',
        uiStyle: 'midnight',
        dataCanvas: 'auto',
        accentColor: null,
        fontSize: 'medium',
        fontFamily: 'system',
        sequenceFont: 'monaco',
        compactMode: false,
        genomeToolbarIconsOnly: false,
        showWelcomeScreen: true,
        minLineSpacing: 12,
        maxGenesDisplay: 1000,
        trackHeight: 'normal',
        enableAnimations: true,
        enableFileCache: true,
        cacheSize: 500,
        enableGlobalDragging: true,
        dragUpdateGeneFeatures: false,
        dragRealtimeSequenceUpdate: false,
        enableWheelZoom: true,
        invertWheelZoom: false,
        wheelZoomModifier: false,
        wheelZoomFeedback: true,
        enableLLMIntegration: true,
        enableContextualSuggestions: true,
        wheelZoomSensitivity: 0.1,
        wheelZoomToCursor: true,
        wheelZoomMinRange: 100,
        wheelZoomMaxRange: 1000000,
        enableGCContent: true,
        enableProteinTranslation: true,
        enableOperonPrediction: true,
        enableSyntaxHighlighting: true,
        enableAutoSave: true,
        autoSaveInterval: 300,
        enableNotifications: true,
        enableKeyboardShortcuts: true,
        defaultExportFormat: 'fasta',
        includeMetadata: true,
        compressionLevel: 'medium',
        autoBackup: true,
        backupInterval: 24,
        maxBackups: 10,
        deepGeneResearchUrl: 'http://43.196.74.134:3000/',
        chopchopUrl: 'https://chopchop.cbu.uib.no/',
        progenFixerUrl: 'https://progenfixer.biodesign.ac.cn',
        securityProfile: 'balanced',
        disableAiSecurityRestrictions: false,
        warnBeforeAiFileWrites: true,
        warnBeforeInternetDownloads: true,
        showSecurityNotifications: true,
        enablePluginSecurityValidation: false,
        enablePluginSandboxMode: true,
        blockUntrustedPluginSources: true,
      },
      chatboxSettings: {},
    };
  }

  /**
   * Get default evolution configuration structure
   */
  getDefaultEvolutionConfig() {
    return {
      version: '1.0.0',
      lastModified: new Date().toISOString(),

      // Storage configuration
      storageConfig: {
        maxConversations: 1000,
        maxHistoryLength: 10000,
        autoSave: true,
        autoSaveInterval: 5000, // 5 seconds
        enableBackup: true,
        backupInterval: 86400000, // 24 hours
        compressionEnabled: true,
        maxFileSize: 50 * 1024 * 1024, // 50MB
      },

      // History data structure
      historyData: {
        conversations: [],
        analysisRecords: [],
        pluginGenerationHistory: [],
        evolutionTimeline: [],
        storageStats: {
          totalConversations: 0,
          totalMessages: 0,
          totalAnalysisCount: 0,
          totalPluginsGenerated: 0,
          firstRecordDate: null,
          lastUpdateDate: null,
          storageSize: 0,
        },
      },

      // Analysis engine configuration
      analysisConfig: {
        enableRealTimeAnalysis: true,
        failureDetectionKeywords: [
          'error',
          'failed',
          'cannot',
          'unable',
          'not available',
          'not found',
          'not supported',
          'not implemented',
          'sorry',
          'unfortunately',
          'not possible',
        ],
        successDetectionKeywords: [
          'success',
          'completed',
          'done',
          'finished',
          'resolved',
          'working',
          'created',
          'generated',
          'saved',
        ],
        minConversationLength: 3, // Minimum messages before analysis
        analysisThreshold: 0.7, // Confidence threshold for analysis
        pluginGenerationThreshold: 0.8, // Threshold to trigger plugin generation
      },

      // Plugin generation configuration
      pluginGenerationConfig: {
        enabled: true,
        autoGenerate: false, // Manual approval required
        testingEnabled: true,
        maxGenerationAttempts: 3,
        templateEngine: 'default',
        codeValidation: true,
        securityScan: true,
        outputDirectory: 'src/renderer/modules/Plugins/Generated',
      },

      // User interface configuration
      uiConfig: {
        showEvolutionPanel: true,
        showAnalysisResults: true,
        showPluginGeneration: true,
        notificationsEnabled: true,
        autoRefreshInterval: 10000, // 10 seconds
        maxDisplayItems: 100,
      },

      // Export configuration
      exportConfig: {
        defaultFormat: 'json',
        includeSensitiveData: false,
        compressionLevel: 6,
        timestampFormat: 'ISO',
        supportedFormats: ['json', 'csv', 'txt'],
      },
    };
  }

  /**
   * Initialize configuration system
   */
  async initializeConfig() {
    try {
      await this.loadConfig();
      this.setupAutoSave();

      // Clean up any oversized data from previous sessions
      this.cleanupOversizedData();

      console.log('Configuration system initialized');
    } catch (error) {
      console.error('Failed to initialize configuration:', error);
      // Use default config on failure
      this.config = this.getDefaultConfig();
    }
  }

  /**
   * Load configuration from file or localStorage
   */
  async loadConfig() {
    console.log('=== loadConfig Debug Start ===');
    console.log('this.configPath:', this.configPath);

    if (typeof window !== 'undefined' && window.electronAPI?.loadConfigData) {
      console.log('Loading configuration from main-process config IPC');
      try {
        await this.loadFromMainConfig();
      } catch (error) {
        console.warn('File-based configuration unavailable, falling back to localStorage:', error.message);
        this.loadFromLocalStorage();
      }
    } else {
      console.log('Loading configuration from LOCALSTORAGE (fallback)');
      // localStorage fallback
      this.loadFromLocalStorage();
    }
    console.log('=== loadConfig Debug End ===');
  }

  /**
   * Load configuration from main process (Electron)
   */
  async loadFromMainConfig() {
    const result = await window.electronAPI.loadConfigData();
    if (!result?.success) {
      throw new Error(result?.error || 'Failed to load configuration from main process');
    }

    if (result.configPath) {
      this.configPath = result.configPath;
    }

    this.configDiagnostics = result.diagnostics || [];
    if (this.configDiagnostics.length) {
      const sections = this.configDiagnostics.map(item => item.section).join(', ');
      console.warn('Configuration sections could not be read:', sections);
      window.genomeBrowser?.showNotification?.(
        'Could not read settings: ' + sections + '. Original files have been preserved.',
        'warning'
      );
    }
    const loadedConfig = result.config || {};
    if (loadedConfig.main) {
      this.config = this.mergeConfig(this.config, loadedConfig.main);
    }

    for (const section of [
      'llm',
      'ui',
      'chat',
      'app',
      'generalSettings',
      'chatboxSettings',
      'evolution',
      'blast',
      'marketplace',
    ]) {
      if (loadedConfig[section]) {
        this.config[section] = this.mergeConfig(this.config[section], loadedConfig[section]);
      }
    }

    this.applyPreferencesSection(loadedConfig.preferences);
    // Capture the view before local migrations so imported settings are edits.
    this.persistedView = this.buildPersistableConfig();
    const llmUnavailable = this.configDiagnostics.some(item => item.section === 'llm');
    if (!llmUnavailable && !loadedConfig.llm) {
      try {
        const legacy = JSON.parse(localStorage.getItem('llmConfiguration'));
        if (legacy) this.config.llm = this.mergeConfig(this.config.llm, legacy);
      } catch (error) {
        console.warn('Could not load legacy provider settings:', error.message);
      }
    }

    if (this.interfaceLanguage) this.rememberInterfaceLanguage(this.interfaceLanguage);

    // Keep the BLAST+ setup (owned by its own window, in localStorage) and its
    // persisted copy in step: whichever exists fills in the other.
    let hasStoredBlastTools = false;
    try {
      hasStoredBlastTools = !!localStorage.getItem('blast-config');
    } catch (error) {
      hasStoredBlastTools = false;
    }
    if (hasStoredBlastTools) {
      this.syncBlastToolsFromStorage();
    } else {
      this.restoreBlastToolsToStorage();
    }

    if (!llmUnavailable && loadedConfig.llm?.localCustomConfigs === undefined) {
      try {
        const legacy = JSON.parse(localStorage.getItem('localCustomConfigs'));
        if (legacy) this.config.llm.localCustomConfigs = legacy;
      } catch (error) {
        console.warn('Could not load legacy endpoint configurations:', error.message);
      }
    }

    const marketplaceUnavailable = this.configDiagnostics.some(item => item.section === 'marketplace');
    if (!marketplaceUnavailable && !loadedConfig.marketplace) {
      this.migrateMarketplaceSettingsFromLocalStorage();
    }
    this.migrateBlastDatabasesFromLocalStorage();
    console.log('Configuration loaded from main-process config IPC');
  }

  async loadFromFiles() {
    return this.loadFromMainConfig();
  }

  /**
   * Load configuration from localStorage (fallback)
   */
  loadFromLocalStorage() {
    try {
      console.log('Loading configuration from localStorage...');

      // Load LLM config (backward compatibility)
      const llmConfig = localStorage.getItem('llmConfiguration');
      if (llmConfig) {
        const parsed = JSON.parse(llmConfig);
        this.config.llm.providers = { ...this.config.llm.providers, ...parsed.providers };
        this.config.llm.currentProvider = parsed.currentProvider;
        if (parsed.modelTypes) this.config.llm.modelTypes = parsed.modelTypes;
        for (const { key } of Object.values(configExecutionSettings?.fields || {})) {
          if (Object.hasOwn(parsed, key)) this.config.llm[key] = parsed[key];
        }
        console.log('LLM configuration loaded from localStorage:', {
          currentProvider: this.config.llm.currentProvider,
          providersCount: Object.keys(this.config.llm.providers).length,
        });
      } else {
        console.log('No LLM configuration found in localStorage');
      }

      // Load UI preferences
      const uiConfig = localStorage.getItem('uiPreferences');
      if (uiConfig) {
        this.config.ui = { ...this.config.ui, ...JSON.parse(uiConfig) };
        console.log('UI preferences loaded from localStorage');
      }

      if (!this.isGenomeView && !this.isSettingsDocument) this.loadLocalChatHistory();

      // Load app settings
      const appSettings = localStorage.getItem('appSettings');
      if (appSettings) {
        this.config.app = { ...this.config.app, ...JSON.parse(appSettings) };
        console.log('App settings loaded from localStorage');
      }

      // Load general settings (UI Style, theme, accent color, etc.)
      const generalSettings = localStorage.getItem('generalSettings');
      if (generalSettings) {
        this.config.generalSettings = { ...JSON.parse(generalSettings) };
        console.log('General settings loaded from localStorage:', {
          uiStyle: this.config.generalSettings.uiStyle,
          themeMode: this.config.generalSettings.themeMode,
        });
      }

      // Load chatbox settings
      const chatboxSettings = localStorage.getItem('chatboxSettings');
      if (chatboxSettings) {
        this.config.chatboxSettings = { ...JSON.parse(chatboxSettings) };
        console.log('ChatBox settings loaded from localStorage');
      }

      // Load the remaining preference sections (search, tracks, agents, MCP, ...)
      const preferences = localStorage.getItem('preferences');
      if (preferences) {
        this.applyPreferencesSection(JSON.parse(preferences));
      }

      // Load marketplace settings and installed plugins
      const marketplaceSettings = localStorage.getItem('marketplaceSettings');
      if (marketplaceSettings) {
        this.config.marketplace = { ...this.config.marketplace, ...JSON.parse(marketplaceSettings) };
        console.log('Marketplace settings loaded from localStorage:', {
          installed: Object.keys(this.config.marketplace.installed || {}).length,
          sources: this.config.marketplace.sources?.length,
        });
      } else {
        console.log('No marketplace settings found in localStorage');
      }

      // Load BLAST databases (migration from localStorage)
      const blastDatabases = localStorage.getItem('blast_custom_databases');
      if (blastDatabases) {
        try {
          const savedData = JSON.parse(blastDatabases);
          let databases;

          if (Array.isArray(savedData)) {
            // Old format - direct array
            databases = savedData;
            console.log('Loading BLAST databases from old localStorage format');
          } else if (savedData.databases) {
            // New format - with metadata
            databases = savedData.databases;
            console.log('Loading BLAST databases from new localStorage format');
          }

          if (databases) {
            // Convert array format to object format for ConfigManager
            const databasesObject = {};
            databases.forEach(([id, data]) => {
              databasesObject[id] = data;
            });

            this.config.blast.customDatabases = databasesObject;
            this.config.blast.metadata.lastUpdated = new Date().toISOString();
            this.config.blast.metadata.totalDatabases = databases.length;
            console.log(`Migrated ${databases.length} BLAST databases from localStorage`);
          }
        } catch (error) {
          console.error('Error migrating BLAST databases from localStorage:', error);
        }
      }

      console.log('Configuration loaded from localStorage successfully');
    } catch (error) {
      console.error('Error loading configuration from localStorage:', error);
    }
  }

  migrateMarketplaceSettingsFromLocalStorage() {
    try {
      const marketplaceSettings = localStorage.getItem('marketplaceSettings');
      if (!marketplaceSettings) return;

      const parsed = JSON.parse(marketplaceSettings);
      this.config.marketplace = { ...this.config.marketplace, ...parsed };
      console.log('Marketplace settings migrated from localStorage:', {
        installed: Object.keys(this.config.marketplace.installed || {}).length,
        sources: this.config.marketplace.sources?.length,
      });
    } catch (error) {
      console.error('Error migrating marketplace settings from localStorage:', error);
    }
  }

  /**
   * Save configuration
   */
  async saveConfig({ requireMain = false } = {}) {
    try {
      await this.waitForInitialization();
      if (typeof window !== 'undefined' && window.electronAPI?.saveConfigData) {
        const savedToMain = await this.saveToMainConfig();
        if (savedToMain) return savedToMain;
        if (requireMain) return { success: false, credentialsPersisted: false };
      }
      return this.saveToLocalStorage();
    } catch (error) {
      console.error('Error saving configuration:', error);
      return { success: false, credentialsPersisted: false };
    }
  }

  /**
   * Backward-compatible alias used by older managers.
   */
  async save() {
    return this.saveConfig();
  }

  /**
   * Whether the hardened renderer has direct filesystem access.
   *
   * In the context-isolated app this is intentionally false, and configuration
   * should use localStorage or IPC-backed APIs instead of probing renderer
   * filesystem modules on every startup.
   */
  canUseRendererFileSystem() {
    return false;
  }

  /**
   * Validate and clean data before saving to prevent JSON.stringify errors
   */
  validateAndCleanData(data, maxSize = 50 * 1024 * 1024) {
    // 50MB default limit (increased from 10MB)
    try {
      // Create a deep copy to avoid modifying original data
      const cleanData = JSON.parse(JSON.stringify(data));

      // Check if data has historyData that might be too large
      if (cleanData.historyData) {
        console.log('Validating historyData size...');

        // Truncate large arrays in historyData
        const maxArrayLength = 1000; // Limit arrays to 1000 items

        if (cleanData.historyData.conversations && Array.isArray(cleanData.historyData.conversations)) {
          if (cleanData.historyData.conversations.length > maxArrayLength) {
            console.warn(
              `Truncating conversations array from ${cleanData.historyData.conversations.length} to ${maxArrayLength} items`
            );
            cleanData.historyData.conversations = cleanData.historyData.conversations.slice(-maxArrayLength);
          }
        }

        if (cleanData.historyData.analysisRecords && Array.isArray(cleanData.historyData.analysisRecords)) {
          if (cleanData.historyData.analysisRecords.length > maxArrayLength) {
            console.warn(
              `Truncating analysisRecords array from ${cleanData.historyData.analysisRecords.length} to ${maxArrayLength} items`
            );
            cleanData.historyData.analysisRecords = cleanData.historyData.analysisRecords.slice(-maxArrayLength);
          }
        }

        if (
          cleanData.historyData.pluginGenerationHistory &&
          Array.isArray(cleanData.historyData.pluginGenerationHistory)
        ) {
          if (cleanData.historyData.pluginGenerationHistory.length > maxArrayLength) {
            console.warn(
              `Truncating pluginGenerationHistory array from ${cleanData.historyData.pluginGenerationHistory.length} to ${maxArrayLength} items`
            );
            cleanData.historyData.pluginGenerationHistory =
              cleanData.historyData.pluginGenerationHistory.slice(-maxArrayLength);
          }
        }

        if (cleanData.historyData.evolutionTimeline && Array.isArray(cleanData.historyData.evolutionTimeline)) {
          if (cleanData.historyData.evolutionTimeline.length > maxArrayLength) {
            console.warn(
              `Truncating evolutionTimeline array from ${cleanData.historyData.evolutionTimeline.length} to ${maxArrayLength} items`
            );
            cleanData.historyData.evolutionTimeline = cleanData.historyData.evolutionTimeline.slice(-maxArrayLength);
          }
        }
      }

      // Check if chat history is too large
      if (cleanData.history && Array.isArray(cleanData.history)) {
        const maxChatHistory = cleanData.maxHistoryLength || 1000;
        if (cleanData.history.length > maxChatHistory) {
          console.warn(`Truncating chat history from ${cleanData.history.length} to ${maxChatHistory} items`);
          cleanData.history = cleanData.history.slice(-maxChatHistory);
        }
      }

      if (cleanData.promptHistory && Array.isArray(cleanData.promptHistory)) {
        const maxPromptHistory = cleanData.maxPromptHistoryLength || 200;
        if (cleanData.promptHistory.length > maxPromptHistory) {
          cleanData.promptHistory = cleanData.promptHistory.slice(-maxPromptHistory);
        }
      }

      // Test if the cleaned data can be stringified
      const testString = JSON.stringify(cleanData);
      const dataSizeBytes = new Blob([testString]).size;

      console.log(`Data size after cleaning: ${(dataSizeBytes / 1024 / 1024).toFixed(2)} MB`);

      if (dataSizeBytes > maxSize) {
        console.warn(
          `Data size ${(dataSizeBytes / 1024 / 1024).toFixed(2)} MB exceeds limit ${(maxSize / 1024 / 1024).toFixed(2)} MB`
        );
        throw new Error(
          `Data too large: ${(dataSizeBytes / 1024 / 1024).toFixed(2)} MB exceeds ${(maxSize / 1024 / 1024).toFixed(2)} MB limit`
        );
      }

      return cleanData;
    } catch (error) {
      console.error('Error validating/cleaning data:', error);

      // If cleaning fails, return a minimal safe version
      if (data.historyData) {
        console.warn('Returning minimal evolution config due to data size issues');
        return this.getDefaultEvolutionConfig();
      } else if (Array.isArray(data.history)) {
        // Respect the configured retention limit even when a detailed trace
        // exceeds the advisory cleaning size. The file writer enforces its
        // byte limit atomically and preserves the previous file on failure.
        return { ...data, history: data.history.slice(-(data.maxHistoryLength || 1000)) };
      }

      return data; // Return original if we can't clean it
    }
  }

  /**
   * Safe JSON stringify with size validation
   */
  safeStringify(data, indent = 2) {
    try {
      const result = JSON.stringify(data, null, indent);
      const sizeBytes = new Blob([result]).size;
      const sizeMB = sizeBytes / 1024 / 1024;

      console.log(`JSON string size: ${sizeMB.toFixed(2)} MB`);

      // JavaScript string length limit is approximately 1GB, but we'll be more conservative
      if (sizeBytes > 100 * 1024 * 1024) {
        // 100MB limit
        throw new Error(`JSON string too large: ${sizeMB.toFixed(2)} MB`);
      }

      return result;
    } catch (error) {
      console.error('Error in safeStringify:', error);
      throw error;
    }
  }

  /**
   * Build the renderer payload for the main-process config store.
   *
   * Keep this intentionally aligned with CONFIG_FILES in src/main/ipc-handlers.js.
   * Runtime-only state such as views, genome sequences, annotations, and transient
   * manager caches must not be spread into this object.
   */
  buildPersistableConfig() {
    const persistableConfig = {
      version: this.config.version,
    };

    const sections = [
      'llm',
      'ui',
      'chat',
      'app',
      'generalSettings',
      'chatboxSettings',
      'evolution',
      'blast',
      'marketplace',
    ];

    sections.forEach(section => {
      if (section === 'evolution') {
        persistableConfig.evolution = this.validateAndCleanData(
          this.config.evolution || this.getDefaultEvolutionConfig()
        );
      } else if (section === 'chat') {
        persistableConfig.chat = this.validateAndCleanData(this.config.chat);
      } else if (this.config[section] !== undefined) {
        persistableConfig[section] = this.validateAndCleanData(this.config[section]);
      }
    });

    persistableConfig.preferences = this.buildPreferencesSection();

    return persistableConfig;
  }

  /**
   * Collect the PREFERENCE_SECTIONS into the object stored as preferences.json.
   * Track settings keep only their type-level entries: per-file overrides are
   * keyed by `<type>::<fileId>` and belong to one loaded file.
   */
  buildPreferencesSection() {
    const preferences = {};
    for (const section of ConfigManager.PREFERENCE_SECTIONS) {
      let value = this.config[section];
      if (value === undefined) continue;
      if (section === 'tracks' && value && typeof value === 'object') {
        value = Object.fromEntries(Object.entries(value).filter(([key]) => !key.includes('::')));
      }
      preferences[section] = this.validateAndCleanData(value);
    }
    return preferences;
  }

  /**
   * Merge a stored preferences object back into the live config. Unknown keys
   * are ignored so a stale or hand-edited file cannot inject runtime state.
   */
  applyPreferencesSection(preferences) {
    if (!preferences || typeof preferences !== 'object' || Array.isArray(preferences)) return;
    for (const section of ConfigManager.PREFERENCE_SECTIONS) {
      if (!Object.hasOwn(preferences, section)) continue;
      const stored = preferences[section];
      const current = this.config[section];
      const isPlainObject = value => value && typeof value === 'object' && !Array.isArray(value);
      this.config[section] =
        isPlainObject(stored) && isPlainObject(current) ? this.mergeConfig(current, stored) : stored;
    }
  }

  // Arrays are single settings. Objects are compared recursively so two
  // renderers can independently update different fields of one provider.
  static editedFields(before, after) {
    if (before === after) return false;
    if (before === undefined && after && typeof after === 'object' && !Array.isArray(after)) {
      before = {};
    }
    if (Array.isArray(before) || Array.isArray(after)) return JSON.stringify(before) !== JSON.stringify(after);
    if (!before || !after || typeof before !== 'object' || typeof after !== 'object') return true;
    const changes = [];
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      const change = ConfigManager.editedFields(before[key], after[key]);
      if (change) changes.push([key, change]);
    }
    return changes.length ? Object.fromEntries(changes) : false;
  }

  /**
   * Save configuration through main process (Electron)
   */
  async saveToMainConfig() {
    const save = (this.pendingConfigSave || Promise.resolve()).then(() => this.writeMainConfig());
    this.pendingConfigSave = save;
    try {
      return await save;
    } finally {
      if (this.pendingConfigSave === save) this.pendingConfigSave = null;
    }
  }

  async writeMainConfig() {
    try {
      if (typeof window === 'undefined' || !window.electronAPI?.saveConfigData) {
        throw new Error('Main-process config save API is unavailable');
      }

      const configForPersistence = this.buildPersistableConfig();
      const cleanConfig = this.validateAndCleanData(configForPersistence);
      const historyRevision = this.historyRevision;
      if (this.persistedView) {
        cleanConfig.editedFields = ConfigManager.editedFields(this.persistedView, configForPersistence) || {};
        // A checkpoint may have persisted messages since the last full save,
        // even when a subsequent explicit deletion returns to the initial [].
        if (historyRevision !== this.savedHistoryRevision) cleanConfig.editedFields.chat = true;
      }
      const result = await window.electronAPI.saveConfigData(cleanConfig);
      if (!result?.success && result?.failedSections?.length) {
        const saved = result.savedSections.join(', ') || 'none';
        window.genomeBrowser?.showNotification?.(
          'Could not save ' + result.failedSections.join(', ') + '. Saved sections: ' + saved,
          'warning'
        );
        return { ...result, credentialsPersisted: false };
      }
      if (!result?.success) {
        throw new Error(result?.error || 'Failed to save configuration through main process');
      }
      if (result.configPath) {
        this.configPath = result.configPath;
      }
      this.savedHistoryRevision = historyRevision;
      if (result.credentialsPersisted !== false) this.persistedView = configForPersistence;
      if (cleanConfig.marketplace) {
        try {
          localStorage.removeItem('marketplaceSettings');
        } catch {
          // Ignore storage cleanup errors
        }
      }
      if (result.credentialsPersisted && cleanConfig.llm?.providers) {
        window.configurationCredentials.clearMigratedFallbackConfiguration(
          localStorage,
          'llmConfiguration',
          cleanConfig.llm
        );
      }
      return result;
    } catch (error) {
      console.error('Error saving configuration through main process:', error);
      return false;
    }
  }

  async saveToFiles() {
    return this.saveToMainConfig();
  }

  /**
   * Resolve this window's stable id (for the lifetime of the window) so chat
   * history can be namespaced. Reads, in order: the live GenomeBrowser app, the
   * ?windowId= query param (available synchronously at load), and a global set
   * by the renderer. Returns null when no window identity is available.
   */
  resolveWindowId() {
    try {
      if (typeof window !== 'undefined') {
        if (window.genomeBrowser && window.genomeBrowser.windowId) {
          return window.genomeBrowser.windowId;
        }
        const fromQuery = new URLSearchParams(window.location.search).get('windowId');
        if (fromQuery) return fromQuery;
        if (window.__codexomicsWindowId) return window.__codexomicsWindowId;
      }
    } catch (e) {
      /* non-fatal */
    }
    return null;
  }

  loadLocalChatHistory() {
    const chatHistoryKey = this.getChatHistoryKey();
    let chatHistory = localStorage.getItem(chatHistoryKey);
    if (!chatHistory) {
      // Electron assigns a fresh timestamp on every launch. In fallback
      // storage, recover the previous history for this window ordinal only.
      const slot = /^(chatHistory::(?:win_|workspace_host_)\d+_)\d+$/.exec(chatHistoryKey)?.[1];
      if (slot) {
        const candidates = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i));
        const previousKey = candidates
          .filter(key => key?.startsWith(slot))
          .sort()
          .pop();
        if (previousKey) chatHistory = localStorage.getItem(previousKey);
      }
    }
    if (!chatHistory && chatHistoryKey !== 'chatHistory') {
      // One-time migration: the first window after upgrade adopts the legacy
      // shared history, then consumes the legacy key so other windows start
      // fresh instead of all loading (and re-saving) the same log.
      const legacy = localStorage.getItem('chatHistory');
      if (legacy) {
        chatHistory = legacy;
        try {
          localStorage.setItem(chatHistoryKey, legacy);
          localStorage.removeItem('chatHistory');
        } catch (e) {
          /* non-fatal */
        }
      }
    }
    if (chatHistory) {
      this.config.chat.history = JSON.parse(chatHistory);
      console.log(`Chat history loaded from localStorage: ${this.config.chat.history.length} messages`);
    }
    const promptHistoryKey = this.getPromptHistoryKey();
    const promptHistory = localStorage.getItem(promptHistoryKey);
    if (promptHistory) {
      try {
        const parsed = JSON.parse(promptHistory);
        if (Array.isArray(parsed)) this.config.chat.promptHistory = parsed;
      } catch (e) {
        /* non-fatal */
      }
    }
  }

  /**
   * localStorage key for this window's chat history. Falls back to the legacy
   * shared 'chatHistory' key when no window identity is available.
   */
  getChatHistoryKey() {
    const windowId = this.resolveWindowId();
    return windowId ? `chatHistory::${windowId}` : 'chatHistory';
  }

  getPromptHistoryKey() {
    const windowId = this.resolveWindowId();
    return windowId ? `promptHistory::${windowId}` : 'promptHistory';
  }

  /**
   * Window ids embed a creation timestamp (win_<counter>_<timestamp>) and change
   * every launch, so namespaced chat histories from closed windows would
   * accumulate. Keep this window's key plus the most recent few; drop the rest.
   */
  pruneOrphanChatHistories(keep = 10) {
    try {
      if (typeof localStorage === 'undefined') return;
      const currentKey = this.getChatHistoryKey();
      const keys = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith('chatHistory::')) keys.push(k);
      }
      if (keys.length <= keep) return;
      const tsOf = k => {
        const m = /_(\d+)$/.exec(k);
        return m ? parseInt(m[1], 10) : 0;
      };
      keys
        .filter(k => k !== currentKey)
        .sort((a, b) => tsOf(b) - tsOf(a))
        .slice(keep - 1)
        .forEach(k => {
          try {
            localStorage.removeItem(k);
          } catch (e) {
            /* ignore */
          }
        });
    } catch (e) {
      /* non-fatal */
    }
  }

  /**
   * Save configuration to localStorage (fallback)
   */
  saveToLocalStorage() {
    let credentialsPersisted = true;
    const saveSetting = (key, value) => {
      const result = window.configurationCredentials.saveFallbackConfiguration(localStorage, key, value, data =>
        this.safeStringify(data)
      );
      credentialsPersisted = credentialsPersisted && result.credentialsPersisted;
    };
    saveSetting('llmConfiguration', {
      providers: this.config.llm.providers,
      modelTypes: this.config.llm.modelTypes,
      currentProvider: this.config.llm.currentProvider,
      ...Object.fromEntries(Object.values(configExecutionSettings?.fields || {}).filter(({ key }) =>
        Object.hasOwn(this.config.llm, key)).map(({ key }) => [key, this.config.llm[key]])),
    });
    if (this.config.llm.localCustomConfigs) saveSetting('localCustomConfigs', this.config.llm.localCustomConfigs);
    saveSetting('uiPreferences', this.config.ui);
    saveSetting('appSettings', this.config.app);
    if (this.config.generalSettings) saveSetting('generalSettings', this.config.generalSettings);
    if (this.config.chatboxSettings && Object.keys(this.config.chatboxSettings).length > 0) {
      saveSetting('chatboxSettings', this.config.chatboxSettings);
    }
    saveSetting('marketplaceSettings', this.config.marketplace);
    saveSetting('preferences', this.buildPreferencesSection());

    if (this.isGenomeView || this.isSettingsDocument) return { success: true, credentialsPersisted };
    const cleanChat = this.validateAndCleanData(this.config.chat);
    localStorage.setItem(this.getChatHistoryKey(), this.safeStringify(cleanChat.history));
    if (Array.isArray(cleanChat.promptHistory)) {
      localStorage.setItem(this.getPromptHistoryKey(), this.safeStringify(cleanChat.promptHistory));
    }
    this.pruneOrphanChatHistories();
    return { success: true, credentialsPersisted };
  }

  /**
   * Clean up oversized data proactively to prevent save errors
   */
  cleanupOversizedData() {
    console.log('🧹 Starting data cleanup to prevent save errors...');

    try {
      let cleaned = false;

      // Clean up chat history if too large
      if (this.config.chat && this.config.chat.history && Array.isArray(this.config.chat.history)) {
        const maxChatHistory = this.config.chat.maxHistoryLength || 1000;
        if (this.config.chat.history.length > maxChatHistory) {
          const oldLength = this.config.chat.history.length;
          this.config.chat.history = this.config.chat.history.slice(-maxChatHistory);
          console.log(`🧹 Cleaned chat history: ${oldLength} → ${this.config.chat.history.length} messages`);
          cleaned = true;
        }
      }

      if (this.config.chat && Array.isArray(this.config.chat.promptHistory)) {
        const maxPromptHistory = this.config.chat.maxPromptHistoryLength || 200;
        if (this.config.chat.promptHistory.length > maxPromptHistory) {
          this.config.chat.promptHistory = this.config.chat.promptHistory.slice(-maxPromptHistory);
          cleaned = true;
        }
      }

      // Clean up evolution data if it exists and is too large
      if (this.config.evolution && this.config.evolution.historyData) {
        const maxArrayLength = 1000;
        const historyData = this.config.evolution.historyData;

        ['conversations', 'analysisRecords', 'pluginGenerationHistory', 'evolutionTimeline'].forEach(arrayName => {
          if (historyData[arrayName] && Array.isArray(historyData[arrayName])) {
            if (historyData[arrayName].length > maxArrayLength) {
              const oldLength = historyData[arrayName].length;
              historyData[arrayName] = historyData[arrayName].slice(-maxArrayLength);
              console.log(`🧹 Cleaned ${arrayName}: ${oldLength} → ${historyData[arrayName].length} items`);
              cleaned = true;
            }
          }
        });
      }

      if (cleaned) {
        console.log('🧹 Data cleanup completed, attempting to save cleaned configuration...');
        // Don't await this to avoid recursive calls
        this.debouncedSave();
      } else {
        console.log('🧹 No cleanup needed - data sizes are within limits');
      }

      return cleaned;
    } catch (error) {
      console.error('🧹 Error during data cleanup:', error);
      return false;
    }
  }

  /**
   * Wait for configuration to be initialized
   */
  async waitForInitialization() {
    if (this.isInitialized) {
      return;
    }

    return new Promise(resolve => {
      const checkInterval = setInterval(() => {
        if (this.isInitialized) {
          clearInterval(checkInterval);
          resolve();
        }
      }, 10); // Check every 10ms
    });
  }

  /**
   * Get configuration value
   */
  get(path, defaultValue = null) {
    try {
      const keys = path.split('.');
      let value = this.config;

      for (const key of keys) {
        if (value && typeof value === 'object' && Object.hasOwn(value, key)) {
          value = value[key];
        } else {
          return defaultValue;
        }
      }

      return value;
    } catch (error) {
      console.error('Error getting config value:', error);
      return defaultValue;
    }
  }

  // A sibling renderer owns the write. Keep subsequent saves and exports in sync.
  rememberIconStyle(style) {
    this.config.generalSettings.iconStyle = style;
    if (this.persistedView?.generalSettings) this.persistedView.generalSettings.iconStyle = style;
  }

  /** Update the cached appearance after a change in any genome window. */
  rememberAppearance(appearance, persisted) {
    const settings = { ...appearance, themeMode: 'light' };
    Object.assign(this.config.generalSettings, settings);
    if (persisted && this.persistedView?.generalSettings) {
      Object.assign(this.persistedView.generalSettings, settings);
    }
  }

  /** Mirror the language already persisted by the main process for settings exports. */
  rememberInterfaceLanguage(language) {
    this.interfaceLanguage = language;
    if (this.config.app && typeof this.config.app === 'object') this.config.app.language = language;
  }

  /**
   * Set configuration value
   */
  async set(path, value) {
    try {
      // Ensure initialization is complete
      await this.waitForInitialization();

      const keys = path.split('.');
      if (!keys.every(ConfigManager.isSafeKey)) throw new Error('Invalid configuration path');
      let obj = this.config;

      for (let i = 0; i < keys.length - 1; i++) {
        const key = keys[i];
        if (!Object.hasOwn(obj, key) || !obj[key] || typeof obj[key] !== 'object') {
          obj[key] = {};
        }
        obj = obj[key];
      }

      obj[keys[keys.length - 1]] = value;

      if (this.config.ui.autoSaveInterval > 0 && this.debouncedSave) {
        this.debouncedSave();
      }
    } catch (error) {
      console.error('Error setting config value:', error);
    }
  }

  /**
   * Set configuration value and save immediately (bypasses debounce)
   * Use this for critical data that must persist immediately
   * @param {string} path - Configuration path (e.g., 'marketplace.installed')
   * @param {any} value - Value to set
   */
  async setAndSaveImmediate(path, value) {
    try {
      // Ensure initialization is complete
      await this.waitForInitialization();

      const keys = path.split('.');
      if (!keys.every(ConfigManager.isSafeKey)) throw new Error('Invalid configuration path');
      let obj = this.config;

      for (let i = 0; i < keys.length - 1; i++) {
        const key = keys[i];
        if (!Object.hasOwn(obj, key) || !obj[key] || typeof obj[key] !== 'object') {
          obj[key] = {};
        }
        obj = obj[key];
      }

      obj[keys[keys.length - 1]] = value;

      // Save immediately without debounce
      console.log(`💾 Immediate save triggered for: ${path}`);
      const saveResult = await this.saveConfig();
      if (saveResult === false || saveResult?.success === false) {
        return false;
      }

      return true;
    } catch (error) {
      console.error('Error in setAndSaveImmediate:', error);
      return false;
    }
  }

  // Settings stay live. Conversations, project bindings and checkpoints
  // belong solely to the automation run and must never reach user storage.
  forAutomation() {
    const owner = this;
    const chat = { history: [], promptHistory: [], maxHistoryLength: 1000, maxPromptHistoryLength: 200 };
    const runtime = Object.create(this);
    Object.defineProperty(runtime, 'config', {
      get: () => ({ ...owner.config, chat }),
    });
    runtime.saveChatCheckpoint = () => {};
    runtime.writeChatCheckpoint = async () => {};
    runtime.saveConfig = (...args) => owner.saveConfig(...args);
    return runtime;
  }

  normalizePromptHistoryEntry(msg) {
    if (!msg || typeof msg !== 'object') return null;
    if (msg.sender && msg.sender !== 'user') return null;
    if (msg.type === 'error') return null;
    const message = typeof msg.message === 'string' ? msg.message : String(msg.message ?? '');
    const rawMeta = msg.metadata && typeof msg.metadata === 'object' ? msg.metadata : null;
    const metadata = {};
    if (Array.isArray(rawMeta?.protocolReferences) && rawMeta.protocolReferences.length) {
      metadata.protocolReferences = rawMeta.protocolReferences;
    }
    if (Array.isArray(rawMeta?.projectFileReferences) && rawMeta.projectFileReferences.length) {
      metadata.projectFileReferences = rawMeta.projectFileReferences;
    }
    if (typeof rawMeta?.composerText === 'string') {
      metadata.composerText = rawMeta.composerText;
    }
    return {
      ...(msg.id ? { id: String(msg.id) } : {}),
      message,
      timestamp: msg.timestamp || new Date().toISOString(),
      ...(Object.keys(metadata).length ? { metadata } : {}),
    };
  }

  recordPromptHistoryEntry(msg) {
    const entry = this.normalizePromptHistoryEntry(msg);
    if (!entry) return;
    if (!Array.isArray(this.config.chat.promptHistory)) {
      this.config.chat.promptHistory = [];
    }
    const list = this.config.chat.promptHistory;
    if (entry.id) {
      const existingIndex = list.findIndex(item => item && String(item.id) === entry.id);
      if (existingIndex >= 0) {
        const existing = list[existingIndex];
        const mergedMetadata = {
          ...(existing?.metadata || {}),
          ...(entry.metadata || {}),
        };
        list[existingIndex] = {
          ...existing,
          ...entry,
          ...(Object.keys(mergedMetadata).length ? { metadata: mergedMetadata } : {}),
        };
        return;
      }
    }
    list.push(entry);
    const maxPromptHistory = this.config.chat.maxPromptHistoryLength || 200;
    if (list.length > maxPromptHistory) {
      this.config.chat.promptHistory = list.slice(-maxPromptHistory);
    }
  }

  recordPromptHistoryFromMessages(messages) {
    if (!Array.isArray(messages)) return;
    for (const msg of messages) {
      if (msg?.sender === 'user') this.recordPromptHistoryEntry(msg);
    }
  }

  getPromptHistory(limit = null) {
    const list = Array.isArray(this.config?.chat?.promptHistory) ? this.config.chat.promptHistory : [];
    return limit ? list.slice(-limit) : list;
  }

  /**
   * Add chat message to history
   */
  addChatMessage(message, sender, timestamp = null, isError = false, protocolReferences = [], extraMetadata = null) {
    const metadata = {};
    if (Array.isArray(protocolReferences) && protocolReferences.length) {
      metadata.protocolReferences = protocolReferences;
    }
    if (extraMetadata && typeof extraMetadata === 'object') {
      if (Array.isArray(extraMetadata.projectFileReferences) && extraMetadata.projectFileReferences.length) {
        metadata.projectFileReferences = extraMetadata.projectFileReferences;
      }
      if (Array.isArray(extraMetadata.pastedTextAttachments) && extraMetadata.pastedTextAttachments.length) {
        const sanitizedPastes = extraMetadata.pastedTextAttachments
          .filter(item => item && typeof item === 'object' && typeof item.textContent === 'string')
          .slice(0, 10)
          .map(item => ({
            ...(item.id ? { id: String(item.id) } : {}),
            kind: 'pasted_text',
            name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : 'Pasted text',
            downloadName:
              typeof item.downloadName === 'string' && item.downloadName.trim()
                ? item.downloadName.trim()
                : 'pasted-text.txt',
            mimeType: 'text/plain',
            size: Number.isFinite(item.size) && item.size >= 0 ? item.size : 0,
            ...(Number.isFinite(item.lineCount) && item.lineCount > 0 ? { lineCount: item.lineCount } : {}),
            ...(Number.isFinite(item.charCount) && item.charCount > 0 ? { charCount: item.charCount } : {}),
            textContent: item.textContent.slice(0, 120000),
            ...(item.truncated ? { truncated: true } : {}),
          }));
        if (sanitizedPastes.length) {
          metadata.pastedTextAttachments = sanitizedPastes;
        }
      }
      if (typeof extraMetadata.composerText === 'string') {
        metadata.composerText = extraMetadata.composerText;
      }
    }
    const chatMessage = {
      ...(Object.keys(metadata).length ? { metadata } : {}),
      ...(isError ? { type: 'error' } : {}),
      message,
      sender,
      timestamp: timestamp || new Date().toISOString(),
      id: Date.now() + Math.random().toString(36).substr(2, 9),
    };

    this.config.chat.history.push(chatMessage);

    // Limit history length
    if (this.config.chat.history.length > this.config.chat.maxHistoryLength) {
      this.config.chat.history = this.config.chat.history.slice(-this.config.chat.maxHistoryLength);
    }

    if (sender === 'user' && !isError && !extraMetadata?.skipPromptHistory) {
      this.recordPromptHistoryEntry(chatMessage);
    }

    this.saveChatCheckpoint();
    return chatMessage.id;
  }

  /** Save a chat checkpoint without waiting for the general settings debounce. */
  saveChatCheckpoint({ restoringSession = false } = {}) {
    if (!restoringSession) this.onChatCheckpoint?.();
    if (!this.config.llm.autoSave || this.chatCheckpointQueued) return;
    this.chatCheckpointQueued = true;
    queueMicrotask(async () => {
      this.chatCheckpointQueued = false;
      await this.writeChatCheckpoint();
    });
  }

  async writeChatCheckpoint() {
    if (this.isGenomeView || this.isSettingsDocument) return;
    try {
      if (window.electronAPI?.saveConfigData) {
        const result = await window.electronAPI.saveConfigData({ chat: this.config.chat });
        if (result?.success) return;
        throw new Error(result?.error || 'Chat history save failed');
      }
    } catch (error) {
      console.warn('Chat checkpoint IPC failed, saving to local storage:', error);
    }
    try {
      localStorage.setItem(this.getChatHistoryKey(), JSON.stringify(this.config.chat.history));
      if (Array.isArray(this.config.chat.promptHistory)) {
        localStorage.setItem(this.getPromptHistoryKey(), JSON.stringify(this.config.chat.promptHistory));
      }
      this.pruneOrphanChatHistories();
    } catch (error) {
      console.error('Error saving chat checkpoint:', error);
    }
  }

  /**
   * Get chat history
   */
  getChatHistory(limit = null) {
    const history = this.config.chat.history;
    return limit ? history.slice(-limit) : history;
  }

  /**
   * Clear chat history
   */
  clearChatHistory() {
    this.config.chat.history = [];
    this.historyRevision = (this.historyRevision || 0) + 1;
    console.log('Chat history cleared');
  }

  /**
   * Set chat history (replace existing history)
   */
  setChatHistory(history) {
    this.config.chat.history = history;
    this.historyRevision = (this.historyRevision || 0) + 1;
    console.log(`Chat history set: ${history.length} messages`);
  }

  /**
   * Add recent file
   */
  addRecentFile(filePath) {
    const recentFiles = this.config.app.recentFiles;

    // Remove if already exists
    const index = recentFiles.indexOf(filePath);
    if (index > -1) {
      recentFiles.splice(index, 1);
    }

    // Add to beginning
    recentFiles.unshift(filePath);

    // Limit length
    if (recentFiles.length > this.config.app.maxRecentFiles) {
      recentFiles.splice(this.config.app.maxRecentFiles);
    }

    if (this.debouncedSave) {
      this.debouncedSave();
    }
  }

  // Mirror the main process's committed list so unrelated settings saves leave it alone.
  rememberRecentFiles(recentFiles) {
    this.config.app.recentFiles = recentFiles;
    if (this.persistedView?.app) this.persistedView.app.recentFiles = [...recentFiles];
  }

  async updateRecentGenomes(filePath) {
    await this.waitForInit();
    const result = await window.ipcRenderer.invoke('config:recent-genomes', filePath);
    if (!result?.success) throw new Error(result?.error || 'Could not save recent genomes');
  }

  /**
   * Sections a settings export carries: the preference files plus
   * PREFERENCE_SECTIONS. Chat history, conversation-evolution data, BLAST
   * database registrations and installed plugins are data, not settings.
   */
  static get SETTINGS_EXPORT_SECTIONS() {
    return ['generalSettings', 'chatboxSettings', 'ui', 'app', 'llm', ...ConfigManager.PREFERENCE_SECTIONS];
  }

  /**
   * Build the object written by Settings > Backup > Export. Every credential
   * (API keys, tokens, Authorization headers) is removed, and so is state that
   * only makes sense on this computer (recent files, saved view sessions).
   */
  buildSettingsExport() {
    this.syncBlastToolsFromStorage();

    const preferences = this.buildPreferencesSection();
    const sections = {};
    for (const section of ConfigManager.SETTINGS_EXPORT_SECTIONS) {
      const value = Object.hasOwn(preferences, section) ? preferences[section] : this.config[section];
      if (value === undefined) continue;
      sections[section] = structuredClone(this.validateAndCleanData(value));
    }

    ConfigManager.stripLocalPermissions(sections);
    if (sections.app) delete sections.app.recentFiles;
    if (sections.ui) delete sections.ui.lastSessionViews;

    window.configurationCredentials.mapConfigurationCredentials(sections, () => undefined);

    const versionInfo = typeof window !== 'undefined' ? window.VERSION_INFO : null;
    return {
      format: 'codexomics-settings',
      formatVersion: 2,
      exported: new Date().toISOString(),
      appVersion: versionInfo?.fullVersion || this.config.version,
      sections,
    };
  }

  /**
   * Apply a settings export. Accepts the current format, the older General
   * Settings export (`{ settings }`) and a full `exportConfig()` file
   * (`{ config }`). Credentials already on this computer are kept whenever the
   * file has none for that field, which is always the case for exports.
   * @returns {Promise<string[]>} The sections that were imported
   */
  async importSettingsExport(data) {
    if (typeof data === 'string') data = JSON.parse(data);
    if (!data || typeof data !== 'object') throw new Error('Invalid settings file');

    let sections;
    if (data.format === 'codexomics-settings' && data.sections && typeof data.sections === 'object') {
      sections = data.sections;
    } else if (data.config && typeof data.config === 'object') {
      sections = data.config;
    } else if (data.settings && typeof data.settings === 'object') {
      sections = { generalSettings: data.settings };
    } else {
      throw new Error('This file is not a CodeXomics settings export');
    }

    await this.waitForInitialization();

    sections = structuredClone(sections);
    ConfigManager.stripLocalPermissions(sections);
    const isPlainObject = value => value && typeof value === 'object' && !Array.isArray(value);
    const imported = [];
    for (const section of ConfigManager.SETTINGS_EXPORT_SECTIONS) {
      if (!Object.hasOwn(sections, section)) continue;
      const incoming = sections[section];
      const current = this.config[section];

      if (isPlainObject(incoming)) {
        if (section === 'app') delete incoming.recentFiles;
        if (section === 'ui') delete incoming.lastSessionViews;
        // A blank or missing credential in the file keeps the one stored here
        window.configurationCredentials.mapConfigurationCredentials(
          incoming,
          (value, previous) => value || (typeof previous === 'string' ? previous : ''),
          isPlainObject(current) ? current : null
        );
      }

      this.config[section] =
        isPlainObject(incoming) && isPlainObject(current) ? this.mergeConfig(current, incoming) : incoming;
      if (section === 'generalSettings') {
        // A preset is a complete choice. Never merge an imported preset with local overrides.
        const style = incoming.iconStyle ?? incoming.genomeToolbarLayout?.iconStyle;
        if (isPlainObject(style)) this.config.generalSettings.iconStyle = style;
      }
      imported.push(section);
    }

    if (imported.length === 0) throw new Error('The file contains no settings this version understands');

    if (imported.includes('blastTools')) this.restoreBlastToolsToStorage();
    await this.saveConfig();
    await this.applyImportedInterfaceLanguage(sections.app?.language ?? sections.general?.language);
    return imported;
  }

  async applyImportedInterfaceLanguage(language) {
    const i18n = window.i18nManager;
    if (i18n?.isLanguageSupported(language)) await i18n.changeLanguage(language);
    if (i18n) this.rememberInterfaceLanguage(i18n.getCurrentLanguage());
  }

  /**
   * The BLAST+ setup window stores its result in localStorage ('blast-config'),
   * which the BLAST runner reads. Mirror it into `blastTools` so the setting is
   * persisted, exported and visible in Settings.
   */
  syncBlastToolsFromStorage() {
    try {
      const stored = localStorage.getItem('blast-config');
      if (stored) this.config.blastTools = JSON.parse(stored);
    } catch (error) {
      console.warn('Could not read BLAST+ tool configuration:', error.message);
    }
    return this.config.blastTools || null;
  }

  /**
   * Write `blastTools` back to the localStorage entry the BLAST runner reads.
   */
  restoreBlastToolsToStorage() {
    try {
      if (this.config.blastTools && typeof this.config.blastTools === 'object') {
        localStorage.setItem('blast-config', JSON.stringify(this.config.blastTools));
      }
    } catch (error) {
      console.warn('Could not restore BLAST+ tool configuration:', error.message);
    }
  }

  /**
   * Export configuration
   */
  async exportConfig(filePath = null) {
    try {
      const exportData = {
        version: this.config.version,
        exported: new Date().toISOString(),
        config: window.configurationCredentials.mapConfigurationCredentials(
          structuredClone(this.config),
          () => undefined
        ),
      };

      ConfigManager.stripLocalPermissions(exportData.config);

      if (filePath) {
        if (typeof window !== 'undefined' && window.electronAPI?.writeFile) {
          const result = await window.electronAPI.writeFile(filePath, JSON.stringify(exportData, null, 2));
          if (!result?.success) {
            throw new Error(result?.error || `Failed to write configuration export: ${filePath}`);
          }
        } else {
          throw new Error('File export requires main-process file write API');
        }
      } else {
        // Download as file in browser
        const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `genome-browser-config-${new Date().toISOString().split('T')[0]}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      }
    } catch (error) {
      console.error('Error exporting configuration:', error);
      throw error;
    }
  }

  /**
   * Import configuration
   */
  async importConfig(data) {
    try {
      if (typeof data === 'string') {
        data = JSON.parse(data);
      }

      if (data.config) {
        await this.waitForInitialization();
        const incoming = structuredClone(data.config);
        ConfigManager.stripLocalPermissions(incoming);
        const next = this.mergeConfig(this.getDefaultConfig(), incoming);
        for (const key of ConfigManager.LOCAL_SECURITY_FIELDS) {
          const value = this.config.generalSettings?.[key];
          if (typeof value === 'boolean') next.generalSettings[key] = value;
        }
        if (typeof this.config.enablePluginSandbox === 'boolean') {
          next.enablePluginSandbox = this.config.enablePluginSandbox;
        }
        if (next.marketplace?.settings && typeof next.marketplace.settings === 'object') {
          next.marketplace.settings.enableSecurityValidation =
            this.config.marketplace?.settings?.enableSecurityValidation === true;
        }
        this.config = next;
        await this.saveConfig();
        await this.applyImportedInterfaceLanguage(data.config.app?.language ?? data.config.general?.language);
        console.log('Configuration imported successfully');
        return true;
      } else {
        throw new Error('Invalid configuration format');
      }
    } catch (error) {
      console.error('Error importing configuration:', error);
      throw error;
    }
  }

  /**
   * Reset configuration to defaults
   */
  async resetConfig(sections = null) {
    try {
      const defaultConfig = this.getDefaultConfig();

      if (sections) {
        // Reset specific sections
        for (const section of sections) {
          if (section in defaultConfig) {
            this.config[section] = defaultConfig[section];
          }
        }
      } else {
        // Reset everything
        this.config = defaultConfig;
      }

      await this.saveConfig();
      console.log('Configuration reset to defaults');
    } catch (error) {
      console.error('Error resetting configuration:', error);
      throw error;
    }
  }

  /**
   * Setup auto-save functionality
   */
  setupAutoSave() {
    if (this.config.ui.autoSaveInterval > 0) {
      this.debouncedSave = this.debounce(() => {
        this.saveConfig();
      }, this.config.ui.autoSaveInterval);
    } else {
      // Always provide a fallback debouncedSave function
      this.debouncedSave = this.debounce(() => {
        this.saveConfig();
      }, 1000); // 1 second fallback
    }
  }

  /**
   * Utility functions
   */
  async fileExists(path) {
    if (typeof window !== 'undefined' && window.electronAPI?.checkFileExists) {
      const result = await window.electronAPI.checkFileExists(path);
      return !!result?.exists;
    }
    return false;
  }

  static isSafeKey(key) {
    return key !== '__proto__' && key !== 'constructor' && key !== 'prototype';
  }

  mergeConfig(target, source) {
    const result = { ...target };

    for (const key in source) {
      if (Object.hasOwn(source, key) && ConfigManager.isSafeKey(key)) {
        if (source[key] && typeof source[key] === 'object' && !Array.isArray(source[key])) {
          result[key] = this.mergeConfig(result[key] || {}, source[key]);
        } else {
          result[key] = source[key];
        }
      }
    }

    return result;
  }

  debounce(func, wait) {
    let timeout;
    return function executedFunction(...args) {
      const later = () => {
        clearTimeout(timeout);
        func(...args);
      };
      clearTimeout(timeout);
      timeout = setTimeout(later, wait);
    };
  }

  /**
   * Get configuration summary for debugging
   */
  getConfigSummary() {
    return {
      version: this.config.version,
      llmProvider: this.config.llm.currentProvider,
      llmProvidersEnabled: Object.keys(this.config.llm.providers).filter(p => this.config.llm.providers[p].enabled),
      theme: this.config.ui.theme,
      chatHistoryLength: this.config.chat.history.length,
      recentFilesCount: this.config.app.recentFiles.length,
      debugMode: this.config.app.debugMode,
    };
  }

  /**
   * Debug method to check storage mechanism
   */
  getStorageInfo() {
    return {
      isElectron: this.isElectron,
      configPath: this.configPath,
      usingFiles: this.configPath !== null,
      usingLocalStorage: this.configPath === null,
      isInitialized: this.isInitialized,
    };
  }

  // BLAST Database specific methods
  async getBlastDatabases() {
    await this.waitForInitialization();
    return this.config.blast.customDatabases || {};
  }

  async setBlastDatabase(id, databaseData) {
    await this.waitForInitialization();

    if (!this.config.blast.customDatabases) {
      this.config.blast.customDatabases = {};
    }

    // Add metadata
    databaseData.lastModified = new Date().toISOString();

    this.config.blast.customDatabases[id] = databaseData;
    this.config.blast.metadata.lastUpdated = new Date().toISOString();
    this.config.blast.metadata.totalDatabases = Object.keys(this.config.blast.customDatabases).length;

    await this.saveConfig();
    console.log(`BLAST database ${id} saved to config`);
  }

  async removeBlastDatabase(id) {
    await this.waitForInitialization();

    if (this.config.blast.customDatabases && this.config.blast.customDatabases[id]) {
      delete this.config.blast.customDatabases[id];
      this.config.blast.metadata.lastUpdated = new Date().toISOString();
      this.config.blast.metadata.totalDatabases = Object.keys(this.config.blast.customDatabases).length;

      await this.saveConfig();
      console.log(`BLAST database ${id} removed from config`);
      return true;
    }
    return false;
  }

  async updateBlastDatabase(id, updates) {
    await this.waitForInitialization();

    if (this.config.blast.customDatabases && this.config.blast.customDatabases[id]) {
      this.config.blast.customDatabases[id] = {
        ...this.config.blast.customDatabases[id],
        ...updates,
        lastModified: new Date().toISOString(),
      };
      this.config.blast.metadata.lastUpdated = new Date().toISOString();

      await this.saveConfig();
      console.log(`BLAST database ${id} updated in config`);
      return true;
    }
    return false;
  }

  async clearBlastDatabases() {
    await this.waitForInitialization();

    this.config.blast.customDatabases = {};
    this.config.blast.metadata.lastUpdated = new Date().toISOString();
    this.config.blast.metadata.totalDatabases = 0;

    await this.saveConfig();
    console.log('All BLAST databases cleared from config');
  }

  async getBlastSettings() {
    await this.waitForInitialization();
    return this.config.blast.settings || {};
  }

  async setBlastSettings(settings) {
    await this.waitForInitialization();

    this.config.blast.settings = {
      ...this.config.blast.settings,
      ...settings,
    };

    await this.saveConfig();
    console.log('BLAST settings updated');
  }

  async migrateBlastDatabasesFromLocalStorage() {
    console.log('=== Starting BLAST database migration from localStorage ===');

    try {
      const localStorageData = localStorage.getItem('blast_custom_databases');
      if (!localStorageData) {
        console.log('No BLAST databases found in localStorage to migrate');
        return { success: true, migrated: 0 };
      }

      const savedData = JSON.parse(localStorageData);
      let databases;

      if (Array.isArray(savedData)) {
        databases = savedData;
        console.log('Found old format BLAST databases in localStorage');
      } else if (savedData.databases) {
        databases = savedData.databases;
        console.log('Found new format BLAST databases in localStorage');
      } else {
        throw new Error('Invalid BLAST database format in localStorage');
      }

      let migratedCount = 0;
      for (const [id, data] of databases) {
        await this.setBlastDatabase(id, {
          ...data,
          migratedFrom: 'localStorage',
          migrationDate: new Date().toISOString(),
        });
        migratedCount++;
      }

      // Update migration metadata
      this.config.blast.metadata.migrationVersion = '1.0';
      this.config.blast.metadata.lastMigration = new Date().toISOString();
      await this.saveConfig();

      console.log(`Successfully migrated ${migratedCount} BLAST databases from localStorage`);

      // Optionally clean up localStorage after successful migration
      if (migratedCount > 0) {
        localStorage.removeItem('blast_custom_databases');
        localStorage.removeItem('blast_custom_databases_backup');
        console.log('Cleaned up localStorage after successful migration');
      }

      return { success: true, migrated: migratedCount };
    } catch (error) {
      console.error('Error migrating BLAST databases from localStorage:', error);
      return { success: false, error: error.message };
    }
  }

  // View state management methods
  async getViewStates() {
    await this.waitForInitialization();
    return this.config.views?.states || {};
  }

  async setViewState(viewId, viewState) {
    await this.waitForInitialization();

    if (!this.config.views) {
      this.config.views = { states: {}, activeViewId: null, lastSessionViews: [], restoreViewsOnStartup: true };
    }
    if (!this.config.views.states) {
      this.config.views.states = {};
    }

    // Add metadata
    viewState.lastSaved = new Date().toISOString();
    viewState.viewId = viewId;

    this.config.views.states[viewId] = viewState;

    // Update last session views list
    if (!this.config.views.lastSessionViews.includes(viewId)) {
      this.config.views.lastSessionViews.push(viewId);
    }

    // Limit stored views
    const maxViews = this.config.ui?.viewSettings?.maxStoredViews || 50;
    const allViewIds = Object.keys(this.config.views.states);
    if (allViewIds.length > maxViews) {
      // Remove oldest views
      const sortedViews = allViewIds.sort((a, b) => {
        const timeA = new Date(this.config.views.states[a].lastSaved || 0);
        const timeB = new Date(this.config.views.states[b].lastSaved || 0);
        return timeA - timeB;
      });

      const viewsToRemove = sortedViews.slice(0, allViewIds.length - maxViews);
      viewsToRemove.forEach(id => {
        delete this.config.views.states[id];
        const index = this.config.views.lastSessionViews.indexOf(id);
        if (index > -1) {
          this.config.views.lastSessionViews.splice(index, 1);
        }
      });
    }

    if (this.config.ui?.viewSettings?.autoSaveViewStates && this.debouncedSave) {
      this.debouncedSave();
    }

    console.log(`View state saved for: ${viewId}`);
  }

  async getViewState(viewId) {
    await this.waitForInitialization();
    return this.config.views?.states?.[viewId] || null;
  }

  async removeViewState(viewId) {
    await this.waitForInitialization();

    if (this.config.views?.states?.[viewId]) {
      delete this.config.views.states[viewId];

      // Remove from last session views
      const index = this.config.views.lastSessionViews.indexOf(viewId);
      if (index > -1) {
        this.config.views.lastSessionViews.splice(index, 1);
      }

      await this.saveConfig();
      console.log(`View state removed for: ${viewId}`);
      return true;
    }
    return false;
  }

  async setActiveView(viewId) {
    await this.waitForInitialization();

    if (!this.config.views) {
      this.config.views = { states: {}, activeViewId: null, lastSessionViews: [], restoreViewsOnStartup: true };
    }

    this.config.views.activeViewId = viewId;

    if (this.config.ui?.viewSettings?.autoSaveViewStates && this.debouncedSave) {
      this.debouncedSave();
    }
  }

  async getActiveView() {
    await this.waitForInitialization();
    return this.config.views?.activeViewId || null;
  }

  async getLastSessionViews() {
    await this.waitForInitialization();
    return this.config.views?.lastSessionViews || [];
  }

  async clearViewStates() {
    await this.waitForInitialization();

    if (!this.config.views) {
      this.config.views = { states: {}, activeViewId: null, lastSessionViews: [], restoreViewsOnStartup: true };
    }

    this.config.views.states = {};
    this.config.views.lastSessionViews = [];
    this.config.views.activeViewId = null;

    await this.saveConfig();
    console.log('All view states cleared');
  }

  async getViewSettings() {
    await this.waitForInitialization();
    return this.config.ui?.viewSettings || {};
  }

  async setViewSettings(settings) {
    await this.waitForInitialization();

    if (!this.config.ui.viewSettings) {
      this.config.ui.viewSettings = {};
    }

    this.config.ui.viewSettings = {
      ...this.config.ui.viewSettings,
      ...settings,
    };

    await this.saveConfig();
    console.log('View settings updated');
  }

  /**
   * Get search settings
   */
  getSearchSettings() {
    const defaultSettings = {
      caseSensitive: false,
      reverseComplement: false,
      partialMatches: true,
      searchGeneNames: true,
      searchSequence: true,
      searchFeatures: true,
      searchProtein: false,
      minLength: 3,
      maxResults: 100,
      timeout: 30,
      highlightMatches: true,
      showContext: true,
      contextLength: 50,
      saveHistory: true,
      historyLimit: 50,
    };

    return this.config?.search?.settings || defaultSettings;
  }

  /**
   * Set search settings
   */
  setSearchSettings(settings) {
    if (!this.config.search) {
      this.config.search = { settings: {}, history: [] };
    }

    this.config.search.settings = {
      ...this.config.search.settings,
      ...settings,
    };

    if (this.debouncedSave) {
      this.debouncedSave();
    }
    console.log('Search settings updated');
  }

  /**
   * Get search history
   */
  getSearchHistory() {
    return this.config?.search?.history || [];
  }

  /**
   * Add search to history
   */
  addSearchToHistory(searchTerm, settings = {}) {
    if (!this.config.search) {
      this.config.search = { settings: {}, history: [] };
    }

    const historyItem = {
      term: searchTerm,
      timestamp: new Date().toISOString(),
      settings: settings,
    };

    // Add to beginning of history
    this.config.search.history.unshift(historyItem);

    // Limit history size
    const maxHistory = this.config.search.settings?.historyLimit || 50;
    if (this.config.search.history.length > maxHistory) {
      this.config.search.history = this.config.search.history.slice(0, maxHistory);
    }

    if (this.debouncedSave) {
      this.debouncedSave();
    }
  }

  /**
   * Clear search history
   */
  clearSearchHistory() {
    if (this.config.search) {
      this.config.search.history = [];
      this.debouncedSave();
      console.log('Search history cleared');
    }
  }

  /**
   * Get modal settings
   */
  getModalSettings() {
    return this.config?.modalSettings || {};
  }

  /**
   * Set modal settings
   */
  setModalSettings(settings) {
    if (!this.config.modalSettings) {
      this.config.modalSettings = {};
    }

    this.config.modalSettings = {
      ...this.config.modalSettings,
      ...settings,
    };

    if (this.debouncedSave) {
      this.debouncedSave();
    }
    console.log('Modal settings updated');
  }
}

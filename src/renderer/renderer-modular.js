/* global ActionManager, AdvancedSearchManager, AnnotationReviewManager, BaseCompositionAnalyzer, BenchmarkManager, BlastManager, BookmarkPanelUI, ChatManager, CheckpointManager, ConfigManager, EnhancedCitationDisplay, ExportManager, ExternalToolsManager, FileManager, GeneAttachmentsManager, GeneNotesManager, GeneralSettingsManager, GenomeNavigationBar, HighlightManager, HighlightRegionsUI, InternalMCPServer, LLMConfigManager, MCPBridge, ModalDragManager, MultiAgentSettingsManager, MultiFileManager, NavigationManager, NotificationService, TrackStateManager, PluginManagementUI, PrimerDetailsPanel, PrimerManager, PrimerBindingService, PrimerLibraryUI, ReadsManager, ResizableModalManager, ScreenshotManager, SequenceUtils, SidecarManager, StorageMemorySettingsManager, GenomeViewManager, ThemeManager, TrackRenderer, UIManager, VERSION_INFO, GenomeTabManager, ipcRenderer */
// User Timing entries are local to this view and contain no project data.
function markGenomeStartup(phase) {
  const timing = globalThis.performance;
  const name = 'codexomics:' + phase;
  if (timing?.mark && !timing.getEntriesByName?.(name)?.length) timing.mark(name);
}
markGenomeStartup('scripts-ready');
console.log('Executing src/renderer/renderer-modular.js');
/* global PlasmidView, DirectSequenceEditSession, SequenceDirectEditorController */
// ipcRenderer is exposed globally by PluginManagementUI.js (window.ipcRenderer)
(typeof window !== 'undefined' && window.path) || {
  basename: filePath =>
    String(filePath || '')
      .replace(/\\/g, '/')
      .split('/')
      .filter(Boolean)
      .pop() || '',
};

// Toast notification helper — replaces alert() with non-blocking notifications
// Prefers the unified GenomeBrowser top-right notification renderer when available
const notify = (function () {
  let _ns = null;
  return function (message, type = 'warning') {
    const normalizedType = type === 'warn' ? 'warning' : type;
    if (typeof window !== 'undefined' && typeof window.genomeBrowser?.showNotification === 'function') {
      window.genomeBrowser.showNotification(message, normalizedType);
      return;
    }
    if (!_ns && typeof NotificationService !== 'undefined') {
      _ns = new NotificationService();
      window._notificationService = _ns;
    }
    if (_ns) {
      _ns.toast(message, normalizedType === 'warning' ? 'warn' : normalizedType);
    } else {
      // Fallback: use alert for critical messages only
      if (normalizedType === 'error') alert(message);
    }
  };
})();

// Force reload - timestamp: 2025-05-31 15:01

// Load Smart Execution System modules early
if (typeof window !== 'undefined') {
  // Load FunctionCallsOrganizer
  const loadFunctionCallsOrganizer = () => {
    return new Promise((resolve, reject) => {
      if (typeof FunctionCallsOrganizer !== 'undefined') {
        resolve();
        return;
      }
      // Check if script is already loading
      const existingScript = document.querySelector('script[src="modules/FunctionCallsOrganizer.js"]');
      if (existingScript) {
        existingScript.onload = resolve;
        return;
      }
      const script = document.createElement('script');
      script.src = 'modules/FunctionCallsOrganizer.js';
      script.onload = resolve;
      script.onerror = reject;
      document.head.appendChild(script);
    });
  };

  // Load SmartExecutor
  const loadSmartExecutor = () => {
    return new Promise((resolve, reject) => {
      if (typeof SmartExecutor !== 'undefined') {
        resolve();
        return;
      }
      // Check if script is already loading
      const existingScript = document.querySelector('script[src="modules/SmartExecutor.js"]');
      if (existingScript) {
        existingScript.onload = resolve;
        return;
      }
      const script = document.createElement('script');
      script.src = 'modules/SmartExecutor.js';
      script.onload = resolve;
      script.onerror = reject;
      document.head.appendChild(script);
    });
  };

  // Load ModalDragManager
  const loadModalDragManager = () => {
    return new Promise((resolve, reject) => {
      if (typeof ModalDragManager !== 'undefined') {
        resolve();
        return;
      }
      // Check if script is already loading
      const existingScript = document.querySelector('script[src="modules/ModalDragManager.js"]');
      if (existingScript) {
        existingScript.onload = resolve;
        return;
      }
      const script = document.createElement('script');
      script.src = 'modules/ModalDragManager.js';
      script.onload = resolve;
      script.onerror = reject;
      document.head.appendChild(script);
    });
  };

  // Load ResizableModalManager
  const loadResizableModalManager = () => {
    return new Promise((resolve, reject) => {
      if (typeof ResizableModalManager !== 'undefined') {
        resolve();
        return;
      }
      // Check if script is already loading
      const existingScript = document.querySelector('script[src="modules/ResizableModalManager.js"]');
      if (existingScript) {
        existingScript.onload = resolve;
        return;
      }
      const script = document.createElement('script');
      script.src = 'modules/ResizableModalManager.js';
      script.onload = resolve;
      script.onerror = reject;
      document.head.appendChild(script);
    });
  };

  // Load Plugin Function Calls Integrator
  const loadPluginFunctionCallsIntegrator = () => {
    return new Promise((resolve, reject) => {
      if (typeof PluginFunctionCallsIntegrator !== 'undefined') {
        resolve();
        return;
      }
      // Check if script is already loading
      const existingScript = document.querySelector('script[src="modules/PluginFunctionCallsIntegrator.js"]');
      if (existingScript) {
        existingScript.onload = resolve;
        return;
      }
      const script = document.createElement('script');
      script.src = 'modules/PluginFunctionCallsIntegrator.js';
      script.onload = resolve;
      script.onerror = reject;
      document.head.appendChild(script);
    });
  };

  // Load GenomeStudioRPCHandler
  const loadGenomeStudioRPCHandler = () => {
    return new Promise((resolve, reject) => {
      if (typeof GenomeStudioRPCHandler !== 'undefined') {
        resolve();
        return;
      }
      // Check if script is already loading
      const existingScript = document.querySelector('script[src="modules/GenomeStudioRPCHandler.js"]');
      if (existingScript) {
        existingScript.onload = resolve;
        return;
      }
      const script = document.createElement('script');
      script.src = 'modules/GenomeStudioRPCHandler.js';
      script.onload = resolve;
      script.onerror = reject;
      document.head.appendChild(script);
    });
  };

  // Load InternalMCPServer
  const loadInternalMCPServer = () => {
    return new Promise((resolve, reject) => {
      if (typeof InternalMCPServer !== 'undefined') {
        resolve();
        return;
      }
      // Check if script is already loading
      const existingScript = document.querySelector('script[src="modules/InternalMCPServer.js"]');
      if (existingScript) {
        existingScript.onload = resolve;
        return;
      }
      const script = document.createElement('script');
      script.src = 'modules/InternalMCPServer.js';
      script.onload = resolve;
      script.onerror = reject;
      document.head.appendChild(script);
    });
  };

  // Load modules in sequence (without benchmark modules - they will be loaded on demand)
  const internalMCPServerModuleReady = loadFunctionCallsOrganizer()
    .then(() => loadPluginFunctionCallsIntegrator())
    .then(() => loadSmartExecutor())
    .then(() => loadModalDragManager())
    .then(() => loadResizableModalManager())
    .then(() => loadGenomeStudioRPCHandler())
    .then(() => loadInternalMCPServer());
  // GenomeBrowser.initializeInternalMCPServer() waits on this. A fixed delay lost
  // the race on a cold start, which left every MCP genome tool call unanswered.
  window.internalMCPServerModuleReady = internalMCPServerModuleReady;
  // General Settings waits on this promise instead of polling for the managers.
  window.modalManagersReady = internalMCPServerModuleReady
    .then(() => {
      console.log('✅ Smart Execution System modules loaded successfully');
      // Initialize ModalDragManager and ResizableModalManager
      const isSettingsDoc = new URLSearchParams(window.location.search).has('settingsDocument');
      if (typeof ModalDragManager !== 'undefined') {
        window.modalDragManager = new ModalDragManager();
        // Auto-initialize management modals after DOM is ready (not needed in Settings document mode)
        if (!isSettingsDoc) {
          setTimeout(() => {
            window.modalDragManager.initializeAllModals();
          }, 500);
        }
      }

      if (typeof ResizableModalManager !== 'undefined') {
        window.resizableModalManager = new ResizableModalManager();
      }
    })
    .catch(error => {
      console.warn('⚠️ Failed to load Smart Execution System modules:', error);
    });
}
/**
 * Main GenomeBrowser class - now modular and organized
 */
class GenomeBrowser {
  constructor() {
    this.isSettingsDocument = new URLSearchParams(window.location.search).has('settingsDocument');
    // Initialize ConfigManager first
    this.configManager = new ConfigManager();
    window.i18nManager = new window.I18nManager(this.configManager);
    document.querySelectorAll('.modal').forEach(modal => window.i18nManager.observeDOM(modal));
    window.i18nManager.init().catch(error => console.warn('Could not initialize interface translations:', error));

    // Initialize SidecarManager for per-file metadata (notes, attachments)
    this.sidecarManager =
      !this.isSettingsDocument && typeof SidecarManager !== 'undefined'
        ? new SidecarManager({
            getSourceSha256: genomePath =>
              genomePath === this.loadedGenomePath ? this.loadedGenomeSourceSha256 : null,
            isImportingGenome: () => this.fileManager?.isLoadingGenome === true,
          })
        : null;
    if (this.sidecarManager) {
      console.log('✅ SidecarManager initialized');
    }

    this.activityLog = new window.ActivityLog(this);
    if (!this.isSettingsDocument && window.WorkspaceActions) {
      this.workspaceActions = new window.WorkspaceActions(this);
      this.workspaceActions.bindDialog();
    }
    this.fileManager = new FileManager(this);
    this.trackRenderer = new TrackRenderer(this);
    this.navigationManager = new NavigationManager(this);
    if (!this.isSettingsDocument) {
      // Positional region highlights: a persistent, per-view overlay layer that is
      // independent of the single-slot sequence selection (see HighlightManager).
      if (typeof HighlightManager !== 'undefined') {
        this.highlightManager = new HighlightManager(this);
        window.highlightManager = this.highlightManager;
      }
      if (typeof HighlightRegionsUI !== 'undefined') {
        this.highlightsUI = new HighlightRegionsUI(this);
        window.highlightsUI = this.highlightsUI;
      }
      if (typeof BookmarkPanelUI !== 'undefined') {
        this.bookmarkPanelUI = new BookmarkPanelUI(this);
        window.bookmarkPanelUI = this.bookmarkPanelUI;
      }
      this.genomeNavigationBar = new GenomeNavigationBar(this);
    }
    this.uiManager = new UIManager(this);
    this.sequenceUtils = new SequenceUtils(this);
    if (!this.isSettingsDocument) {
      this.exportManager = new ExportManager(this);
      this.screenshotManager = new ScreenshotManager(this);
      this.readsManager = new ReadsManager(this); // Initialize reads manager
      this.trackStateManager = new TrackStateManager(this); // Add track state manager
    }
    this.blastManager = new BlastManager(this); // Initialize BLAST manager
    if (!this.isSettingsDocument) {
      this.multiFileManager = new MultiFileManager(this); // Initialize multi-file manager
      if (typeof BaseCompositionAnalyzer !== 'undefined') {
        this.baseCompositionAnalyzer = new BaseCompositionAnalyzer(this); // Read base composition at a coordinate
      }
    }

    // Initialize citation system
    this.citationCollector = new Map();
    this.citationCounter = 0;

    // Initialize enhanced citation display (will be set up after DOM is ready)
    this.enhancedCitationDisplay = null;

    // Initialize View Management System (for multi-genome analysis) - delayed to ensure DOM is ready
    if (this.isSettingsDocument) {
      this.viewManager = new GenomeViewManager(this);
    } else {
      this.initializeGenomeViewManager();
      this.initializeGenomeTabManager();
      this.initializeInternalMCPServer();
      this.initializeActionSystem();
    }

    // State
    this.currentChromosome = null;
    this.currentSequence = {};
    this.currentAnnotations = {};
    this.currentVariants = {};
    this.currentReads = {}; // Keep for backward compatibility, but will be managed by ReadsManager
    this.currentPosition = { start: 0, end: 1000 };
    this.loadedFiles = [];
    this.sequenceLength = 0;
    this.operons = [];
    this.loadedOperons = []; // User-loaded operon data
    this.mappedOperons = null; // Cache for mapped operons to avoid re-mapping on every view update
    this.operonMappingChromosome = null; // Track which chromosome operons are mapped to
    this.selectedGene = null;
    this.selectedPrimer = null;
    this.userDefinedFeatures = {};
    this.nextFeatureId = 1;
    this.sequenceSelection = { start: null, end: null, active: false };
    this.highlights = []; // Positional region highlights (per-view, session-only)

    // Track visibility state
    this.trackVisibility = {
      genes: true,
      gc: true,
      variants: false,
      reads: false,
      proteins: false,
      primers: false,
      sequence: true, // Bottom sequence panel
      sequenceLine: false, // Single-line sequence track
      actions: false, // Add actions track
      wig: true, // Add WIG tracks visibility
    };

    // Feature type visibility
    this.featureVisibility = {
      genes: false,
      CDS: true,
      mRNA: true,
      tRNA: true,
      rRNA: true,
      promoter: true,
      terminator: true,
      regulatory: true,
      source: false, // Default: don't show source features
      misc_feature: true,
      repeat_region: true,
      bed_feature: true,
      other: true, // For comment, note, and unknown types
    };

    this.currentFile = null;
    this.loadedGenomePath = null;
    this.searchResults = [];
    this.currentSearchIndex = 0;

    // Visual settings
    this.viewMode = 'overview'; // 'overview' or 'detail'
    this.basePairsPerPixel = 10;
    this.minBasePairsPerPixel = 0.1;
    this.maxBasePairsPerPixel = 1000;
    this.ZOOM_SENSITIVITY = 0.1;

    this._cachedCharWidth = null; // Cache for character width measurement

    // Operon color assignment
    this.operonColors = [
      '#e74c3c',
      '#3498db',
      '#2ecc71',
      '#f39c12',
      '#9b59b6',
      '#e67e22',
      '#1abc9c',
      '#34495e',
      '#f1c40f',
      '#e91e63',
    ];
    this.operonColorIndex = 0;
    this.operonColorMap = new Map(); // Map operon names to colors

    // User-defined features storage
    this.currentSequenceSelection = null; // Track current sequence selection
    this.wigTrackOrder = []; // Stable order for WIG tracks
    this.annotationTracks = []; // List of additional annotation track instances (GFF/BED)

    // Initialize track visibility
    this.visibleTracks = new Set(['genes', 'gc', 'sequence']); // Default visible tracks (sequence = bottom panel, sequenceLine = single-line track)

    // Initialize gene filters (corresponds to featureVisibility)
    this.geneFilters = {
      genes: false,
      CDS: true,
      mRNA: true,
      tRNA: true,
      rRNA: true,
      promoter: true,
      terminator: true,
      regulatory: true,
      misc_feature: true,
      repeat_region: true,
      bed_feature: true,
      other: true,
      source: false, // Default: don't show source features
    };

    // Gene Details sidebar settings
    this.geneDetailSettings = {
      deepGeneResearchPrompt:
        'Please perform a Deep Gene Research of {geneName} gene in {organism}. After research is complete, please provide the downloadable URLs for the final research report and detailed research data (workflow, sources, metadata), and include a CodeXomics annotationProposal with conservative updates, literature evidence, confidence, EC/GO/KO/pathway terms, and source references for merging into the selected gene. If the Deep Gene Research tool is not available, please remind me to connect the Deep Gene Research Server.',
    };

    this.init();
  }

  getQualifierValue(qualifiers, key) {
    return window.AnnotationCitations.getQualifierValue(qualifiers, key);
  }

  getAllQualifierValues(qualifiers, key) {
    return window.AnnotationCitations.getAllQualifierValues(qualifiers, key);
  }

  getAnnotationNoteResearchDate(value) {
    return window.AnnotationCitations.getAnnotationNoteResearchDate(value);
  }

  splitAnnotationNoteSections(value) {
    return window.AnnotationCitations.splitAnnotationNoteSections(value);
  }

  renderAnnotationNoteBody(value) {
    return window.AnnotationCitations.renderAnnotationNoteBody(this, value);
  }

  renderAnnotationNoteSources(sources) {
    return window.AnnotationCitations.renderAnnotationNoteSources(this, sources);
  }

  init() {
    // Force reload timestamp: 2025-05-31-15:05
    console.log('🚀 GenomeBrowser initialization starting...');

    // Step 0: Initialize version information
    console.log('📋 Initializing version information...');
    this.initializeVersionInfo();

    // Step 1: Setup basic event listeners
    console.log('📝 Setting up event listeners...');
    this.setupEventListeners();
    this.plasmidView = new PlasmidView(this);
    if (typeof DirectSequenceEditSession !== 'undefined' && typeof SequenceDirectEditorController !== 'undefined') {
      this.directEditSession = new DirectSequenceEditSession(this);
      this.directEditorController = new SequenceDirectEditorController(this, this.directEditSession);
      this.sequenceEditing = new window.SequenceEditingCoordinator(this, this.directEditSession, this.directEditorController);
      window.addEventListener('beforeunload', event => {
        if (this.directEditSession?.hasAnyUnsavedEdits?.()) {
          event.preventDefault();
          event.returnValue = '';
        }
      });
    }
    if (!this.isSettingsDocument) {
      this.uiManager.applySavedSidebarVisibility?.().catch(error => {
        console.error('❌ Failed to apply saved sidebar visibility:', error);
      });
    }

    // Step 2: Setup feature filters
    console.log('🔧 Setting up feature filter listeners...');
    this.setupFeatureFilterListeners();

    // Step 3: Initialize user features
    console.log('👤 Initializing user features...');
    this.initializeUserFeatures();

    // Step 4: Initialize LLM configuration
    console.log('🤖 About to initialize LLMConfigManager...');
    try {
      this.llmConfigManager = new LLMConfigManager(this, this.configManager);
      console.log('✅ LLMConfigManager initialized successfully');
    } catch (error) {
      console.error('❌ Error initializing LLMConfigManager:', error);
    }

    // Step 5: Initialize ChatManager
    console.log('💬 About to initialize ChatManager...');
    try {
      this.chatManager = new ChatManager(this, this.configManager);
      console.log('✅ ChatManager initialized successfully');
    } catch (error) {
      console.error('❌ Error initializing ChatManager:', error);
    }

    console.log('🛡️ About to initialize AnnotationReviewManager...');
    try {
      if (typeof AnnotationReviewManager !== 'undefined') {
        this.annotationReviewManager = new AnnotationReviewManager(this);
        window.annotationReviewManager = this.annotationReviewManager;
        console.log('✅ AnnotationReviewManager initialized successfully');
      } else {
        this.annotationReviewManager = null;
        console.warn('⚠️ AnnotationReviewManager class not found');
      }
    } catch (error) {
      this.annotationReviewManager = null;
      console.error('❌ Error initializing AnnotationReviewManager:', error);
    }

    // Step 5.1: Benchmark System (will be loaded on demand when menu is accessed)
    console.log('🧪 Benchmark System will be loaded on demand...');
    this.benchmarkManager = null; // Initialize as null, will be created when needed
    this.benchmarkInitializationPromise = null;

    // Step 5.2: Initialize MultiAgentSettingsManager
    console.log('🤖 About to initialize MultiAgentSettingsManager...');
    try {
      this.multiAgentSettingsManager = new MultiAgentSettingsManager(this.configManager);
      window.multiAgentSettingsManager = this.multiAgentSettingsManager;
      console.log('✅ MultiAgentSettingsManager initialized successfully');
    } catch (error) {
      console.error('❌ Error initializing MultiAgentSettingsManager:', error);
    }

    // Step 5.3: Initialize the Skills tab of the Agent Settings modal
    try {
      this.skillsSettingsManager = new SkillsSettingsManager(this.chatManager);
      window.skillsSettingsManager = this.skillsSettingsManager;
      console.log('✅ SkillsSettingsManager initialized successfully');
    } catch (error) {
      console.error('❌ Error initializing SkillsSettingsManager:', error);
    }

    try {
      if (typeof StorageMemorySettingsManager !== 'undefined') {
        this.storageMemorySettingsManager = new StorageMemorySettingsManager(this.configManager);
        window.storageMemorySettingsManager = this.storageMemorySettingsManager;
      }
    } catch (error) {
      console.error('❌ Error initializing StorageMemorySettingsManager:', error);
    }

    // Step 5.5: Plugin Management UI and its development tools load on first use.
    this.pluginManagementUI = null;
    this.pluginManagementInitializationPromise = null;

    // Step 5.6: Initialize General Settings Manager
    console.log('⚙️ About to initialize GeneralSettingsManager...');
    try {
      this.generalSettingsManager = new GeneralSettingsManager(this.configManager);

      // Initialize ThemeManager first so GeneralSettingsManager can use it
      try {
        this.themeManager = new ThemeManager(this.configManager);
        window.themeManager = this.themeManager;
      } catch (tmError) {
        console.error('❌ Error creating ThemeManager:', tmError);
      }

      // Initialize ThemeManager then GeneralSettingsManager sequentially.
      // Both await ConfigManager.waitForInit() internally, ensuring config is loaded.
      // The settings controls must reflect the shared appearance before they are initialized.
      const initSequence = async () => {
        // 1. ThemeManager must be ready before GeneralSettingsManager applies UI style
        if (this.themeManager) {
          await this.themeManager.init();
          console.log('✅ ThemeManager initialized with style:', this.themeManager.getCurrentStyle());
        }

        // 2. GeneralSettingsManager loads settings and applies them (including UI style)
        await this.generalSettingsManager.init();
        console.log('✅ GeneralSettingsManager initialized successfully');

        // Initialize global dragging setting after settings are loaded
        this.globalDraggingEnabled = this.generalSettingsManager.getSettings().enableGlobalDragging !== false;
        this.setGlobalDragging(this.globalDraggingEnabled);

        // Initialize drag update behavior (both default OFF)
        if (this.navigationManager) {
          const loaded = this.generalSettingsManager.getSettings();
          this.navigationManager.setDragUpdateGeneFeatures(loaded.dragUpdateGeneFeatures === true);
          this.navigationManager.setDragRealtimeSequenceUpdate(loaded.dragRealtimeSequenceUpdate === true);
        }
      };

      this.settingsReady = initSequence().catch(error => {
        console.error('❌ Error in settings initialization sequence:', error);
        this.globalDraggingEnabled = true; // Default to true when settings can't be loaded
      });

      window.generalSettingsManager = this.generalSettingsManager; // Make globally available
    } catch (error) {
      console.error('❌ Error initializing GeneralSettingsManager:', error);
      this.globalDraggingEnabled = true; // Default to true when initialization fails
    }

    // Step 5.6.1: Load Gene Details Settings
    console.log('⚙️ Loading Gene Details settings...');
    this.loadGeneDetailSettings();
    // Preference sections arrive asynchronously; read them again once loaded,
    // and drop track settings that were cached from defaults before that.
    Promise.resolve(this.configManager?.waitForInit?.()).then(() => {
      this.loadGeneDetailSettings();
      this.trackRenderer?.clearTrackSettingsCache?.();
    });

    // Step 5.6.2: Initialize Gene Attachments Manager
    console.log('📎 About to initialize GeneAttachmentsManager...');
    try {
      if (typeof GeneAttachmentsManager !== 'undefined') {
        this.geneAttachmentsManager = new GeneAttachmentsManager(this, this.configManager, this.sidecarManager);
        window.geneAttachmentsManager = this.geneAttachmentsManager;
        console.log('✅ GeneAttachmentsManager initialized successfully');
      } else {
        console.warn('⚠️ GeneAttachmentsManager class not found, will be loaded on demand');
        this.geneAttachmentsManager = null;
      }
    } catch (error) {
      console.error('❌ Error initializing GeneAttachmentsManager:', error);
      this.geneAttachmentsManager = null;
    }

    // Step 5.6.3: Initialize Gene Notes Manager
    console.log('📝 About to initialize GeneNotesManager...');
    try {
      if (typeof GeneNotesManager !== 'undefined') {
        this.geneNotesManager = new GeneNotesManager(this, this.configManager, this.sidecarManager);
        window.geneNotesManager = this.geneNotesManager;
        console.log('✅ GeneNotesManager initialized successfully');
      } else {
        console.warn('⚠️ GeneNotesManager class not found, will be loaded on demand');
        this.geneNotesManager = null;
      }
    } catch (error) {
      console.error('❌ Error initializing GeneNotesManager:', error);
      this.geneNotesManager = null;
    }

    // Step 5.6.4: Initialize Primer Manager
    console.log('🧬 About to initialize PrimerManager...');
    try {
      if (typeof PrimerManager !== 'undefined') {
        this.primerManager = new PrimerManager(this, this.configManager, this.sidecarManager);
        window.primerManager = this.primerManager;

        // Wire the real-time binding-site prediction engine. Primer binding sites
        // are predicted on demand (viewport-scoped, cached, worker-backed) rather
        // than stored — see PrimerBindingService.
        if (typeof PrimerBindingService !== 'undefined') {
          const savedStringency = this.configManager?.get('primers.stringency', null);
          this.primerBindingService = new PrimerBindingService(
            this,
            savedStringency ? { stringency: savedStringency } : {}
          );
          this.primerManager.setBindingService(this.primerBindingService);
          window.primerBindingService = this.primerBindingService;
          console.log('✅ PrimerBindingService wired for real-time prediction');
        }

        if (typeof PrimerLibraryUI !== 'undefined') {
          this.primerLibraryUI = new PrimerLibraryUI(this);
          window.primerLibraryUI = this.primerLibraryUI;
        }

        console.log('✅ PrimerManager initialized successfully');
      } else {
        console.warn('⚠️ PrimerManager class not found');
        this.primerManager = null;
      }
    } catch (error) {
      console.error('❌ Error initializing PrimerManager:', error);
      this.primerManager = null;
    }

    // Step 5.7: Initialize External Tools Manager
    console.log('🔧 About to initialize ExternalToolsManager...');
    try {
      this.externalToolsManager = new ExternalToolsManager(this);
      this.externalToolsManager
        .init()
        .then(() => {
          console.log('✅ ExternalToolsManager initialized successfully');
        })
        .catch(error => {
          console.error('❌ Error initializing ExternalToolsManager:', error);
        });

      window.externalToolsManager = this.externalToolsManager; // Make globally available
    } catch (error) {
      console.error('❌ Error initializing ExternalToolsManager:', error);
    }

    // Step 5.8: Initialize Advanced Search Manager
    console.log('🔍 About to initialize AdvancedSearchManager...');
    try {
      if (typeof AdvancedSearchManager !== 'undefined') {
        this.advancedSearchManager = new AdvancedSearchManager(this);
        window.advancedSearchManager = this.advancedSearchManager;
        console.log('✅ AdvancedSearchManager initialized successfully');
      } else {
        console.warn('⚠️ AdvancedSearchManager class not found');
        this.advancedSearchManager = null;
      }
    } catch (error) {
      console.error('❌ Error initializing AdvancedSearchManager:', error);
      this.advancedSearchManager = null;
    }

    // Step 5.9: Removed Conversation Evolution System (cleanup completed)

    // Add global tool validation function for debugging
    window.validateAllTools = () => {
      if (this.chatManager && this.chatManager.validateAllTools) {
        return this.chatManager.validateAllTools();
      } else {
        console.warn('ChatManager or validateAllTools method not available');
        return null;
      }
    };

    // Step 6: Setup IPC communication
    console.log('📡 Setting up IPC communication...');
    if (this.isSettingsDocument) return;
    this.setupIPC();
    this.updateStatus('Ready');

    // Step 7: Make globally available
    console.log('🌐 Making instance globally available...');
    window.genomeBrowser = this;
    window.genomeApp = this; // For compatibility with ChatManager
    window.app = this; // For benchmark system compatibility

    // Step 8: Initialize UI components
    console.log('🎨 Initializing UI components...');
    this.uiManager.initializeSplitter();
    this.uiManager.initializeHorizontalSplitter();

    // Step 9: Add resize listener
    console.log('📏 Adding window resize listener...');
    window.addEventListener('resize', () => {
      this.uiManager.handleWindowResize();
    });

    // Step 10: Final initialization steps
    console.log('🎉 CodeXomics initialized successfully!');

    // Initialize MCP server status check
    this.initializeMCPServerStatus();
  }

  /**
   * Initialize version information display
   */
  initializeVersionInfo() {
    try {
      // Update version tag in header
      const versionTag = document.getElementById('version-tag');
      if (versionTag && typeof VERSION_INFO !== 'undefined') {
        versionTag.textContent = VERSION_INFO.displayVersion;
      }

      // Update document title
      this.updateAppTitle();

      // Make version info globally available
      if (typeof VERSION_INFO !== 'undefined') {
        window.appVersion = VERSION_INFO;
        console.log(`✅ Version information initialized: ${VERSION_INFO.appTitle}`);
      } else {
        console.warn('⚠️ VERSION_INFO not available');
      }
    } catch (error) {
      console.error('❌ Error initializing version information:', error);
    }
  }

  /**
   * Update app title bar with the loaded genome file path
   */
  updateAppTitle() {
    if (typeof VERSION_INFO === 'undefined') return;

    let title = VERSION_INFO.appTitle;

    // Add windowId if available
    if (this.windowId) {
      title += ` [${this.windowId}]`;
    }

    // Add loaded genome path if available
    if (this.loadedGenomePath) {
      title += ` - ${this.loadedGenomePath}`;
    }

    document.title = title;
    console.log(`📋 Updated document title to: ${title}`);
  }

  /**
   * Initialize Action Management System
   */
  initializeInternalMCPServer() {
    // Initialize Internal MCP Server for direct communication with main process MCP server
    // once its script has loaded (see internalMCPServerModuleReady above).
    Promise.resolve(window.internalMCPServerModuleReady)
      .catch(() => {})
      .then(() => {
        try {
          if (typeof InternalMCPServer !== 'undefined') {
            this.internalMCPServer = new InternalMCPServer();

            // Initialize with this Genome Studio instance
            this.internalMCPServer.initialize(this);

            // Start the internal server
            this.internalMCPServer.start();
            markGenomeStartup('tools-ready');
            if (this.chatManager?.chatHistoryReady) {
              Promise.resolve(this.chatManager.chatHistoryReady).then(
                () => markGenomeStartup('chat-ready'),
                () => markGenomeStartup('chat-failed')
              );
            }

            window.internalMCPServer = this.internalMCPServer; // Keep for debugging
            console.log('✅ Internal MCP Server initialized and started');

            // Initialize MCPBridge for auto-connect to standalone MCP server once the
            // persisted on/off toggle (preferences.json) has loaded
            Promise.resolve(this.configManager?.waitForInit?.()).finally(() => this.initializeMCPBridge());
          } else {
            console.warn('⚠️ InternalMCPServer class not available');
          }
        } catch (error) {
          console.error('❌ Failed to initialize Internal MCP Server:', error);
        }
      });
  }

  /**
   * Initialize MCPBridge for auto-connection to standalone MCP server
   * This enables CodeXomics to receive tool execution requests from external AI agents
   */
  initializeMCPBridge() {
    try {
      // Restore persisted toggle state; default to true (on) if never set
      const mcpBridgeEnabled = this.configManager ? this.configManager.get('mcpBridgeEnabled', true) : true;

      if (typeof MCPBridge !== 'undefined') {
        this.mcpBridge = new MCPBridge({ windowId: this.windowId });
        this.mcpBridge.setInternalMCPServer(this.internalMCPServer);

        // Sync toggle state with persisted setting
        const toggle = document.getElementById('mcpServerToggle');
        if (toggle) {
          toggle.checked = mcpBridgeEnabled;
        }

        // Only start the bridge if it was previously enabled
        if (mcpBridgeEnabled) {
          window.mcpBridge = this.mcpBridge;
          this.startMCPBridgeWithAvailabilityCheck('initialized');
        } else {
          window.mcpBridge = this.mcpBridge;
          console.log('✅ MCPBridge initialized but not started (was disabled last session)');
        }

        this.updateMCPBridgeUI(mcpBridgeEnabled && this.mcpBridge.isConnected());
      } else {
        // MCPBridge module not loaded, load it dynamically
        const script = document.createElement('script');
        script.src = 'modules/MCPBridge.js';
        script.onload = () => {
          if (typeof MCPBridge !== 'undefined') {
            this.mcpBridge = new MCPBridge({ windowId: this.windowId });
            this.mcpBridge.setInternalMCPServer(this.internalMCPServer);
            window.mcpBridge = this.mcpBridge;

            // Sync toggle state with persisted setting
            const toggle = document.getElementById('mcpServerToggle');
            if (toggle) {
              toggle.checked = mcpBridgeEnabled;
            }

            if (mcpBridgeEnabled) {
              this.startMCPBridgeWithAvailabilityCheck('loaded');
            } else {
              console.log('✅ MCPBridge loaded but not started (was disabled last session)');
            }

            this.updateMCPBridgeUI(mcpBridgeEnabled && this.mcpBridge.isConnected());
          }
        };
        script.onerror = error => {
          console.warn('⚠️ MCPBridge module not available:', error);
        };
        document.head.appendChild(script);
      }
    } catch (error) {
      console.error('❌ Failed to initialize MCPBridge:', error);
    }
  }

  async startMCPBridgeWithAvailabilityCheck(loadState = 'initialized') {
    if (!this.mcpBridge) return;

    // If a genome was already loaded before the bridge starts/connects, seed it so
    // list_genome_tabs reflects the loaded genome instead of "No genome loaded".
    if (this.currentGenomeName && !this.mcpBridge.currentGenomeName) {
      this.mcpBridge.currentGenomeName = this.currentGenomeName;
    }

    let wsPort = 3003;

    try {
      const serverStatus =
        typeof ipcRenderer !== 'undefined' ? await ipcRenderer.invoke('mcp-server-status') : { isRunning: false };
      if (serverStatus?.isRunning && serverStatus.serverType === 'unified-claude-mcp') {
        this.mcpBridge.stop();
        this.updateMCPBridgeUI(false);
        console.log(`✅ In-process MCP server is running; renderer WebSocket bridge is not required`);
        return;
      }

      const settings =
        typeof ipcRenderer !== 'undefined' ? await ipcRenderer.invoke('mcp-server-get-settings') : { wsPort: 3003 };
      wsPort = settings?.wsPort || 3003;
      this.mcpBridge.wsUrl = `ws://localhost:${wsPort}`;

      const portStatus =
        typeof ipcRenderer !== 'undefined'
          ? await ipcRenderer.invoke('mcp-server-check-port', wsPort)
          : { available: true };

      this.mcpBridge.start();
      this.updateMCPBridgeUI(this.mcpBridge.isConnected());

      if (portStatus.available) {
        console.log(`✅ MCPBridge ${loadState} and retrying until MCP WebSocket port ${wsPort} starts listening`);
        return;
      }

      console.log(`✅ MCPBridge ${loadState} and started (MCP WebSocket port ${wsPort} is listening)`);
    } catch (error) {
      this.mcpBridge.wsUrl = `ws://localhost:${wsPort}`;
      this.mcpBridge.start();
      this.updateMCPBridgeUI(this.mcpBridge.isConnected());
      console.warn('⚠️ MCPBridge availability check failed; bridge will keep retrying:', error.message);
    }
  }

  /**
   * Initialize View Management System with DOM ready check
   */
  initializeGenomeViewManager() {
    // Use a timeout to ensure DOM is fully ready
    setTimeout(() => {
      try {
        // Check if DOM elements exist before initializing
        const viewContainer = document.getElementById('viewContainer');
        const newViewButton = document.getElementById('newViewButton');
        const viewSettingsButton = document.getElementById('viewSettingsButton');

        if (!viewContainer || !newViewButton || !viewSettingsButton) {
          console.warn('⚠️ View UI elements not found, retrying GenomeViewManager initialization...');
          // Retry after another delay
          setTimeout(() => this.initializeGenomeViewManager(), 500);
          return;
        }

        // Initialize GenomeViewManager
        this.viewManager = new GenomeViewManager(this);
        console.log('✅ GenomeViewManager initialized successfully');
      } catch (error) {
        console.error('❌ Failed to initialize GenomeViewManager:', error);
        // Retry once more
        setTimeout(() => this.initializeGenomeViewManager(), 1000);
      }
    }, 100); // Initial delay to ensure DOM is ready
  }

  initializeGenomeTabManager() {
    if (this.genomeTabManager) return;
    if (new URLSearchParams(window.location.search || '').get('workspaceView') === '1') return;

    try {
      if (typeof GenomeTabManager !== 'undefined') {
        this.genomeTabManager = new GenomeTabManager(this);
        window.genomeTabManager = this.genomeTabManager;
        this.syncWindowTabIdentity();
        console.log('✅ GenomeTabManager initialized successfully');
      }
    } catch (error) {
      console.error('❌ Failed to initialize GenomeTabManager:', error);
    }
  }

  async syncWindowTabIdentity() {
    try {
      const windowId = window.electronAPI?.getWindowId ? await window.electronAPI.getWindowId() : null;
      if (!windowId) return;

      this.windowId = windowId;
      if (this.mcpBridge) {
        this.mcpBridge.setWindowId(windowId);
      }
      this.updateAppTitle();
      if (this.genomeTabManager) {
        this.genomeTabManager.setWindowId(windowId);
      }
    } catch (error) {
      console.warn('⚠️ Failed to resolve windowId for window tabs:', error.message);
    }
  }

  initializeActionSystem() {
    // Publish readiness after construction and DOM setup, without guessing a startup delay.
    const domReady = document.readyState === 'loading'
      ? new Promise(resolve => document.addEventListener('DOMContentLoaded', resolve, { once: true }))
      : Promise.resolve();
    this.actionSystemReady = domReady.then(() => {
      try {
        this.actionManager = new ActionManager(this);
        window.actionManager = this.actionManager;
      } catch (error) {
        this.actionSystemFailed = true;
        console.error('Action system initialization failed:', error);
      }
      this.directEditorController?.syncUI();
      try {
        if (typeof CheckpointManager !== 'undefined') {
          this.checkpointManager = new CheckpointManager(this);
          window.checkpointManager = this.checkpointManager;
        }
      } catch (error) {
        console.error('Checkpoint initialization failed:', error);
      }
      return Boolean(this.actionManager);
    });
    return this.actionSystemReady;
  }

  /**
   * Load and initialize Benchmark System on demand
   */
  async initializeBenchmarkSystemOnDemand() {
    if (this.benchmarkManager && this.benchmarkManager.isInitialized) {
      console.log('🧪 Benchmark System already initialized');
      return this.benchmarkManager;
    }
    if (this.benchmarkInitializationPromise) {
      return this.benchmarkInitializationPromise;
    }

    console.log('🧪 Loading Benchmark System on demand...');

    this.benchmarkInitializationPromise = (async () => {
      try {
        await this.loadBenchmarkModules();

        if (typeof BenchmarkManager === 'undefined') {
          throw new Error('BenchmarkManager class not available after loading modules');
        }

        const runtime = this.chatManager.createAutomationRuntime('benchmark');
        await runtime.chatHistoryReady;
        this.benchmarkManager = new BenchmarkManager(this, runtime, runtime.configManager);
        window.benchmarkManager = this.benchmarkManager;
        await this.benchmarkManager.initializationPromise;
        console.log('✅ Benchmark System loaded and initialized successfully');
        return this.benchmarkManager;
      } catch (error) {
        this.benchmarkManager = null;
        console.error('❌ Failed to load Benchmark System on demand:', error);
        throw error;
      } finally {
        this.benchmarkInitializationPromise = null;
      }
    })();

    return this.benchmarkInitializationPromise;
  }

  /**
   * Load Benchmark System modules on demand
   */
  async loadBenchmarkModules() {
    const modules = [
      'modules/BenchmarkEvidence.js',
      'modules/BenchmarkStatistics.js',
      'modules/BenchmarkReportGenerator.js',
      'modules/benchmark-suites/BenchmarkEvaluatorBase.js',
      'modules/benchmark-suites/StrictAutomaticEvaluator.js',
      'modules/benchmark-suites/AutomaticComplexSuite.js',
      'modules/benchmark-suites/AutomaticSimpleSuite.js',
      'modules/benchmark-suites/CollaborationSuite.js',
      'modules/benchmark-suites/ScenarioSuite.js',
      'modules/LLMBenchmarkFramework.js',
      'modules/BenchmarkUI.js',
      'modules/BenchmarkManager.js',
    ];

    console.log('📦 Loading benchmark modules...');

    for (const modulePath of modules) {
      if (document.querySelector(`script[src="${modulePath}"]`)) continue;
      await new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = modulePath;
        script.onload = resolve;
        script.onerror = () => reject(new Error(`Failed to load ${modulePath}`));
        document.head.appendChild(script);
      });
    }

    console.log('✅ Benchmark modules loaded');
  }

  setupEventListeners() {
    // Main banner dropdowns
    document.getElementById('openFileBtn').addEventListener('click', () => this.uiManager.toggleFileDropdown());
    document
      .getElementById('openGenomeBtn')
      .addEventListener('click', () => this.fileManager.openSpecificFileType('genome'));
    document
      .getElementById('openPlasmidBtn')
      .addEventListener('click', () => this.fileManager.openSpecificFileType('plasmid'));
    // Annotation file action handler: single entry that asks merge vs. new track when a genome is loaded
    document.getElementById('openAnnotationBtn').addEventListener('click', () => {
      this.uiManager.openAnnotationFileWithChoice();
    });
    document
      .getElementById('openVariantBtn')
      .addEventListener('click', () => this.fileManager.openSpecificFileType('variant'));
    document
      .getElementById('openReadsBtn')
      .addEventListener('click', () => this.fileManager.openSpecificFileType('reads'));
    document
      .getElementById('openWIGBtn')
      .addEventListener('click', () => this.fileManager.openSpecificFileType('tracks'));
    document
      .getElementById('openOperonBtn')
      .addEventListener('click', () => this.fileManager.openSpecificFileType('operon'));
    document
      .getElementById('openBlastBtn')
      .addEventListener('click', () => this.fileManager.openSpecificFileType('blast'));
    document.getElementById('openAnyBtn').addEventListener('click', () => this.fileManager.openSpecificFileType('any'));

    // Export operations - dropdown menu
    document.getElementById('exportFileBtn').addEventListener('click', () => this.uiManager.toggleExportDropdown());
    document.getElementById('exportFastaBtn').addEventListener('click', () => this.exportManager.exportAsFasta());
    document.getElementById('exportGenbankBtn').addEventListener('click', () => this.exportManager.exportAsGenBank());
    document.getElementById('exportCDSFastaBtn').addEventListener('click', () => this.exportManager.exportCDSAsFasta());

    // MCP Bridge control (connection to standalone MCP server)
    const mcpServerToggle = document.getElementById('mcpServerToggle');
    if (mcpServerToggle) {
      mcpServerToggle.addEventListener('change', () => this.toggleMCPBridge());
    }

    // MCP Server start/stop button control
    const mcpServerBtn = document.getElementById('mcpServerBtn');
    if (mcpServerBtn) {
      mcpServerBtn.addEventListener('click', () => this.toggleLocalMCPServer());
    }

    // Listen for MCP Bridge status changes
    window.addEventListener('mcp-bridge-status', e => {
      this.updateMCPBridgeUI(e.detail.connected);
    });
    document
      .getElementById('exportProteinFastaBtn')
      .addEventListener('click', () => this.exportManager.exportProteinAsFasta());
    document.getElementById('exportGFFBtn').addEventListener('click', () => this.exportManager.exportAsGFF());
    document.getElementById('exportBEDBtn').addEventListener('click', () => this.exportManager.exportAsBED());
    document
      .getElementById('exportCurrentViewBtn')
      .addEventListener('click', () => this.exportManager.exportCurrentViewAsFasta());
    document.getElementById('exportPlasmidGenbankBtn').addEventListener('click', () => {
      this.uiManager.closeExportDropdown();
      void this.plasmidView.saveGenBank();
    });
    document.getElementById('exportPlasmidSvgBtn').addEventListener('click', () => {
      this.uiManager.closeExportDropdown();
      void this.plasmidView.exportSvg();
    });
    document.getElementById('exportPlasmidPngBtn').addEventListener('click', () => {
      this.uiManager.closeExportDropdown();
      void this.plasmidView.exportPng();
    });
    document.getElementById('captureFullScreenshotBtn').addEventListener('click', () => {
      this.uiManager.closeExportDropdown();
      this.screenshotManager.captureFullApplicationScreenshot();
    });
    document.getElementById('captureCurrentViewSnapshotBtn').addEventListener('click', () => {
      this.uiManager.closeExportDropdown();
      this.screenshotManager.captureCurrentViewSnapshot();
    });
    // Export configuration button with error handling - use setTimeout to ensure DOM is ready
    setTimeout(() => {
      const exportConfigBtn = document.getElementById('exportConfigBtn');
      if (exportConfigBtn) {
        exportConfigBtn.addEventListener('click', e => {
          console.log('🔧 Export Config button clicked');
          e.preventDefault();
          e.stopPropagation();
          try {
            // Close the export dropdown first
            this.uiManager.closeExportDropdown();

            this.exportManager.showExportConfigDialog();
          } catch (error) {
            console.error('Error opening export config dialog:', error);
            this.showNotification('Error opening export configuration', 'error');
          }
        });
        console.log('✓ Export Config button listener added');
      } else {
        console.warn('✗ Export Config button not found - will retry');
        // Retry after another delay
        setTimeout(() => {
          const retryBtn = document.getElementById('exportConfigBtn');
          if (retryBtn) {
            retryBtn.addEventListener('click', e => {
              console.log('🔧 Export Config button clicked (retry)');
              e.preventDefault();
              e.stopPropagation();
              this.uiManager.closeExportDropdown();
              this.exportManager.showExportConfigDialog();
            });
            console.log('✓ Export Config button listener added (retry)');
          } else {
            console.error('❌ Export Config button still not found after retry');
          }
        }, 1000);
      }
    }, 100);

    // Welcome screen buttons
    document
      .getElementById('welcomeOpenGenomeBtn')
      .addEventListener('click', () => this.fileManager.openSpecificFileType('genome'));
    document
      .getElementById('welcomeOpenPlasmidBtn')
      .addEventListener('click', () => this.fileManager.openSpecificFileType('plasmid'));
    document
      .getElementById('welcomeOpenAnnotationBtn')
      .addEventListener('click', () => this.uiManager.openAnnotationFileWithChoice());
    document
      .getElementById('welcomeOpenVariantBtn')
      .addEventListener('click', () => this.fileManager.openSpecificFileType('variant'));
    document
      .getElementById('welcomeOpenReadsBtn')
      .addEventListener('click', () => this.fileManager.openSpecificFileType('reads'));
    document
      .getElementById('welcomeOpenWIGBtn')
      .addEventListener('click', () => this.fileManager.openSpecificFileType('tracks'));
    document
      .getElementById('welcomeOpenOperonBtn')
      .addEventListener('click', () => this.fileManager.openSpecificFileType('operon'));
    document
      .getElementById('welcomeOpenBlastBtn')
      .addEventListener('click', () => this.fileManager.openSpecificFileType('blast'));
    document
      .getElementById('welcomeOpenAnyBtn')
      .addEventListener('click', () => this.fileManager.openSpecificFileType('any'));

    // Welcome screen drag & drop zone
    this.setupWelcomeDropZone();
    this.fileManager.setupRecentGenomes().catch(error => console.warn('Could not show recent genomes:', error.message));

    // Close dropdown when clicking outside
    document.addEventListener('click', e => {
      if (!e.target.closest('.file-menu-container')) {
        this.uiManager.closeFileDropdown();
        this.uiManager.closeExportDropdown();
      }
    });

    // Search functionality
    document.getElementById('searchBtn').addEventListener('click', () => this.navigationManager.quickSearch());
    document.getElementById('searchInput').addEventListener('keypress', e => {
      if (e.key === 'Enter') this.navigationManager.quickSearch();
    });

    // Advanced Search button
    const advancedSearchBtn = document.getElementById('advancedSearchBtn');
    if (advancedSearchBtn) {
      advancedSearchBtn.addEventListener('click', () => {
        if (this.advancedSearchManager) {
          this.advancedSearchManager.showModal();
        } else {
          console.warn('AdvancedSearchManager not initialized');
        }
      });
    }

    // Position navigation
    document.getElementById('goToBtn').addEventListener('click', () => this.navigationManager.goToPosition());
    document.getElementById('positionInput').addEventListener('keypress', e => {
      if (e.key === 'Enter') this.navigationManager.goToPosition();
    });

    // Navigation controls (genome view)
    document.getElementById('prevBtnGenome').addEventListener('click', () => this.navigationManager.navigatePrevious());
    document.getElementById('nextBtnGenome').addEventListener('click', () => this.navigationManager.navigateNext());

    // Navigation controls (toolbar)
    document.getElementById('goToStartBtn').addEventListener('click', () => this.navigationManager.navigateToStart());
    document.getElementById('pagePrevBtn').addEventListener('click', () => this.navigationManager.navigatePrevious());
    document.getElementById('pageNextBtn').addEventListener('click', () => this.navigationManager.navigateNext());
    document.getElementById('goToEndBtn').addEventListener('click', () => this.navigationManager.navigateToEnd());

    // Zoom controls
    document.getElementById('zoomInBtn').addEventListener('click', () => this.navigationManager.zoomIn());
    document.getElementById('zoomOutBtn').addEventListener('click', () => this.navigationManager.zoomOut());
    document.getElementById('resetZoomBtn').addEventListener('click', () => this.navigationManager.resetZoom());

    // Sequence controls
    // ✅ Copy button is now fully handled by ActionManager (see ActionManager.js line 188-191)
    // No duplicate listener needed here to avoid event conflicts
    // ❌ REMOVED: Copy is now handled by ActionManager
    // document.getElementById('copySequenceHeaderBtn').addEventListener('click', (e) => {
    //     e.stopImmediatePropagation();
    //     this.sequenceUtils.copySequence();
    // });
    document.getElementById('sequenceSettingsBtn').addEventListener('click', () => {
      if (this.trackRenderer) {
        this.trackRenderer.openTrackSettings('sequence');
      }
    });
    document.getElementById('toggleProteinSequenceBtn')?.addEventListener('click', () => {
      this.sequenceUtils.toggleSequenceTrackSetting('showProteinSequence');
    });
    document.getElementById('togglePrimerSequenceBtn')?.addEventListener('click', () => {
      this.sequenceUtils.toggleSequenceTrackSetting('showPrimers');
    });
    const seqRestrictionBtn = document.getElementById('toggleRestrictionSequenceBtn');
    const seqRestrictionMenuBtn = document.getElementById('sequenceRestrictionMenuBtn');
    seqRestrictionBtn?.addEventListener('click', () => {
      this.sequenceUtils.toggleSequenceTrackSetting('showRestrictionSites');
    });
    seqRestrictionBtn?.addEventListener('contextmenu', e => {
      e.preventDefault();
      window.GeneRestrictionOverlay?.openHeaderMenu(this.trackRenderer, seqRestrictionMenuBtn || seqRestrictionBtn, {
        targetTrack: 'sequence',
      });
    });
    seqRestrictionMenuBtn?.addEventListener('click', e => {
      e.stopPropagation();
      window.GeneRestrictionOverlay?.openHeaderMenu(this.trackRenderer, seqRestrictionMenuBtn, {
        targetTrack: 'sequence',
      });
    });
    document.getElementById('toggleComplementaryStrandBtn')?.addEventListener('click', () => {
      this.sequenceUtils.toggleSequenceTrackSetting('showComplementary');
    });
    document.getElementById('toggleSequenceCopyFormatBtn')?.addEventListener('click', () => {
      this.sequenceUtils.toggleSequenceCopyFormat();
    });
    document.getElementById('toggleSequenceCollapseBtn')?.addEventListener('click', () => {
      this.sequenceUtils.toggleSequenceTrackCollapse();
    });

    // Add click event for selected sequences (both gene and manual)
    document.addEventListener('click', e => {
      if (e.target.classList.contains('gene-sequence-selected')) {
        // Provide visual feedback that the sequence is ready to copy
        if (this.sequenceSelection && this.sequenceSelection.active && this.sequenceSelection.source === 'gene') {
          this.showSelectionFeedback();
        } else {
          // Manual selection feedback belongs in the status bar
          this.updateStatus('Sequence is selected. Click "Copy" button to copy.', {
            highlight: true,
            color: '#3b82f6',
            duration: 3000,
            restore: true,
          });
        }
      }
    });

    // An unselectable control can leave the previous text selection in place
    // after a click. Clear it before the control starts its own gesture.
    document.addEventListener(
      'mousedown',
      event => {
        if (event.button !== 0 || getComputedStyle(event.target).userSelect !== 'none') return;
        const selection = window.getSelection();
        if (selection && !selection.isCollapsed) selection.removeAllRanges();
        if (!event.target.closest('button, select, a, [role="button"]')) {
          event.target.closest('#genomeViewer .track-content')?.focus({ preventScroll: true });
        }
      },
      true
    );

    // Modal controls
    this.uiManager.setupModalControls();

    // Chromosome selection
    document.getElementById('chromosomeSelect').addEventListener('change', e => {
      this.sequenceUtils.selectChromosome(e.target.value);
    });

    // Track selection (toolbar checkbox container - using delegation)
    const trackCheckboxes = document.getElementById('trackCheckboxes');
    if (trackCheckboxes) {
      trackCheckboxes.addEventListener('beforetoggle', event => {
        if (event.newState === 'open') this.updateTrackVisibilityUI();
      });
      trackCheckboxes.addEventListener('change', e => {
        if (e.target.type === 'checkbox') {
          window.SidebarControls.changeTrackVisibility(this, e.target, true);
        }
      });
    }

    // Sidebar track controls (using delegation for dynamic instances)
    const sidebarTrackControls = document.getElementById('sidebarTrackControls');
    if (sidebarTrackControls) {
      sidebarTrackControls.addEventListener('change', e => {
        if (e.target.type === 'checkbox') {
          window.SidebarControls.changeTrackVisibility(this, e.target, false);
        }
      });
    }
    // Panel close buttons
    document.querySelectorAll('.close-panel-btn').forEach(btn => {
      btn.addEventListener('click', e => {
        const panelId = e.target.closest('.close-panel-btn').dataset.panel;
        this.uiManager.closePanel(panelId);
      });
    });

    document.getElementById('manageTracks').addEventListener('click', () => {
      trackCheckboxes.hidePopover();
      if (this.plasmidView?.active) this.plasmidView.setOpen(false);
      this.uiManager.openDisplayPanel('tracksSection');
    });

    document.getElementById('returnToSearchResults').addEventListener('click', () => {
      this.navigationManager.returnToSearchResults();
    });
    document.getElementById('previousSearchResult').addEventListener('click', event => {
      this.navigationManager.inspectSearchResult(this.navigationManager.currentSearchIndex - 1, event.currentTarget);
    });
    document.getElementById('nextSearchResult').addEventListener('click', event => {
      this.navigationManager.inspectSearchResult(this.navigationManager.currentSearchIndex + 1, event.currentTarget);
    });

    // Sidebar toggle button (mac-style toggle)
    const toggleSidebarEl = document.getElementById('toggleSidebar');
    if (toggleSidebarEl) {
      toggleSidebarEl.addEventListener('change', () => {
        this.uiManager.toggleSidebar(true);
      });
    }

    // Splitter toggle button
    document.getElementById('splitterToggleBtn').addEventListener('click', () => {
      this.uiManager.toggleSidebarFromSplitter();
    });

    document.getElementById('openSettingsCenterBtn')?.addEventListener('click', () => window.settingsCenter?.open());
    document.getElementById('openKnowledgeBaseBtn')?.addEventListener('click', () => this.openKnowledgeBaseManager());
    document.addEventListener('keydown', event => {
      if (
        (event.metaKey || event.ctrlKey) &&
        event.shiftKey &&
        !event.altKey &&
        String(event.key).toLowerCase() === 'k'
      ) {
        event.preventDefault();
        this.openKnowledgeBaseManager();
      }
    });
    document
      .getElementById('benchmarkBtn')
      ?.addEventListener('click', () => this.openBenchmarkInterface({ toggle: true }));
  }

  openKnowledgeBaseManager() {
    const projectId = window.chatManager?.getBoundProjectId?.() || window.chatManager?.activeProjectId || null;
    window.electronAPI?.openKnowledgeBaseManager?.(projectId ? { projectId } : {});
  }

  showMCPSettingsModal() {
    return window.McpSettingsPanel.showMCPSettingsModal(this);
  }

  /**
   * Load General Settings into its panel and show it. The Settings window
   * displays the panel; `tab` picks the section (appearance, memory, ...).
   * Returns a promise that settles once the values and tab are in place.
   */
  showGeneralSettingsModal(tab = null) {
    if (tab === 'toolUrls') {
      if (window.settingsCenter?.open('tools.external')) return Promise.resolve();
      return this.showExternalToolsModal();
    }
    const modal = document.getElementById('generalSettingsModal');
    if (!modal) {
      console.error('❌ [GeneralSettings] General Settings modal not found');
      return Promise.resolve();
    }

    if (!this.generalSettingsManager) {
      try {
        this.generalSettingsManager = new GeneralSettingsManager(this.configManager);
        window.generalSettingsManager = this.generalSettingsManager;
      } catch (error) {
        console.error('❌ [GeneralSettings] Failed to create GeneralSettingsManager:', error);
        return Promise.resolve();
      }
    }

    const manager = this.generalSettingsManager;
    if (tab) manager.pendingTab = tab;

    const ready = (manager.isInitialized ? manager.loadSettings() : manager.init().then(() => manager.loadSettings()))
      .catch(error => {
        console.error('❌ [GeneralSettings] Error initializing or loading settings:', error);
      })
      .then(() => {
        // Initialize tabs after settings are loaded, even if loading failed
        manager.initializeTabs();
      });

    // Reset drag position so modal re-centers on open
    if (window.modalDragManager) {
      window.modalDragManager.resetPosition('#generalSettingsModal');
    }

    modal.classList.add('show');
    return ready;
  }

  showExternalToolsModal() {
    if (this.externalToolsManager) {
      console.log('🔄 [ExternalTools] Showing external tools configuration modal...');
      return this.externalToolsManager.showConfigurationModal();
    } else {
      console.error('❌ [ExternalTools] ExternalToolsManager not available');
      try {
        this.externalToolsManager = new ExternalToolsManager(this);
        window.externalToolsManager = this.externalToolsManager;
        return this.externalToolsManager
          .init()
          .then(() => {
            console.log('✅ [ExternalTools] ExternalToolsManager initialized successfully');
            return this.externalToolsManager.showConfigurationModal();
          })
          .catch(error => {
            console.error('❌ [ExternalTools] Error initializing ExternalToolsManager:', error);
          });
      } catch (error) {
        console.error('❌ [ExternalTools] Failed to create ExternalToolsManager:', error);
      }
    }
  }

  showEnzymeBrowserModal() {
    this.restrictionEnzymeBrowser ??= new window.RestrictionEnzymeBrowser();
    this.restrictionEnzymeBrowser.open(this.toolExecutor?.services.restriction?.enzymeDb);
  }

  showDNAMarkerBrowserModal() {
    this.dnaMarkerBrowser ??= new window.DNAMarkerBrowser();
    this.dnaMarkerBrowser.open(this.toolExecutor?.services.gel?.markerDb);
  }

  async openBenchmarkInterface(options) {
    try {
      console.log('🧪 Opening Benchmark Interface...');

      // Initialize benchmark manager if not already done
      const benchmarkManager = await this.initializeBenchmarkSystemOnDemand();

      // Show the benchmark interface
      await benchmarkManager.showBenchmarkInterface(options);
    } catch (error) {
      console.error('❌ Failed to open benchmark interface:', error);
      notify('Failed to open benchmark interface. Please check the console for details.', 'error');
    }
  }

  openPerformanceMonitor() {
    // Create a simple performance monitor
    console.log('🔧 Performance Monitor');
    console.log(
      'Memory Usage:',
      performance.memory
        ? {
            used: Math.round(performance.memory.usedJSHeapSize / 1024 / 1024) + ' MB',
            total: Math.round(performance.memory.totalJSHeapSize / 1024 / 1024) + ' MB',
            limit: Math.round(performance.memory.jsHeapSizeLimit / 1024 / 1024) + ' MB',
          }
        : 'Not available'
    );

    const i18n = window.i18nManager;
    const copy = text => i18n?.copy(text) ?? text;
    const memory = performance.memory
      ? `${Math.round(performance.memory.usedJSHeapSize / 1024 / 1024)} MB`
      : copy('Not available');
    notify(
      `${copy('Performance Monitor')}\n\n${copy('Memory Usage:')} ${memory}\n\n${copy('Check console for detailed information.')}`,
      'info'
    );
  }

  openConsoleLogger() {
    // Enhanced console logging
    console.log('🔧 Enhanced Console Logger Activated');
    console.log('Current time:', new Date().toISOString());
    console.log('User agent:', navigator.userAgent);
    console.log('GenomeExplorer state:', {
      currentChromosome: this.currentChromosome,
      currentSequence: this.currentSequence ? 'Loaded' : 'Not loaded',
      trackRenderer: !!this.trackRenderer,
      readsManager: !!this.readsManager,
    });

    const i18n = window.i18nManager;
    const copy = text => i18n?.copy(text) ?? text;
    notify(
      `${copy('Console Logger activated!')}\n\n${copy('Check the browser console for detailed logging information.')}`,
      'info'
    );
  }

  setupMCPModalListeners() {
    return window.McpSettingsPanel.setupMCPModalListeners(this);
  }

  saveMCPSettings() {
    return window.McpSettingsPanel.saveMCPSettings(this);
  }

  showJsonImportModal() {
    return window.McpServerImportExport.showJsonImportModal(this);
  }

  switchJsonImportTab(tab) {
    return window.McpServerImportExport.switchJsonImportTab(tab);
  }

  handleJsonFileSelect(event) {
    return window.McpServerImportExport.handleJsonFileSelect(this, event);
  }

  processJsonImport() {
    return window.McpServerImportExport.processJsonImport(this);
  }

  readFileAsText(file) {
    return window.McpServerImportExport.readFileAsText(file);
  }

  validateJsonImport(jsonData) {
    return window.McpServerImportExport.validateJsonImport(this, jsonData);
  }

  validateServerConfig(server, index) {
    return window.McpServerImportExport.validateServerConfig(this, server, index);
  }

  validateServerConfigV2(server, serverName, index) {
    return window.McpServerImportExport.validateServerConfigV2(this, server, serverName, index);
  }

  isValidUrl(url) {
    return window.McpServerImportExport.isValidUrl(url);
  }

  convertToWebSocketUrl(url) {
    return window.McpServerImportExport.convertToWebSocketUrl(url);
  }

  convertUrlBasedOnTransport(url, transportType) {
    return window.McpServerImportExport.convertUrlBasedOnTransport(this, url, transportType);
  }

  importJsonServers(jsonData, format) {
    return window.McpServerImportExport.importJsonServers(this, jsonData, format);
  }

  showImportStatus(type, message) {
    return window.McpServerImportExport.showImportStatus(type, message);
  }

  showImportResults(results) {
    return window.McpServerImportExport.showImportResults(results);
  }

  exportJsonServers(format) {
    return window.McpServerImportExport.exportJsonServers(this, format);
  }

  toggleExportDropdown() {
    return window.McpServerImportExport.toggleExportDropdown();
  }

  hideExportDropdown() {
    return window.McpServerImportExport.hideExportDropdown();
  }

  populateMCPServersList() {
    return window.McpSettingsPanel.populateMCPServersList(this);
  }

  populateMCPToolsList() {
    return window.McpSettingsPanel.populateMCPToolsList(this);
  }

  updateMCPConnectionStatus() {
    return window.McpSettingsPanel.updateMCPConnectionStatus(this);
  }

  showAddServerModal() {
    return window.McpSettingsPanel.showAddServerModal();
  }

  editMCPServer(serverId) {
    return window.McpSettingsPanel.editMCPServer(this, serverId);
  }

  saveServer(serverId) {
    return window.McpSettingsPanel.saveServer(this, serverId);
  }

  toggleMCPServer(serverId) {
    return window.McpSettingsPanel.toggleMCPServer(this, serverId);
  }

  removeMCPServer(serverId) {
    return window.McpSettingsPanel.removeMCPServer(this, serverId);
  }

  connectAllMCPServers() {
    return window.McpSettingsPanel.connectAllMCPServers(this);
  }

  disconnectAllMCPServers() {
    return window.McpSettingsPanel.disconnectAllMCPServers(this);
  }

  testMCPServerConnection(serverId) {
    return window.McpSettingsPanel.testMCPServerConnection(this, serverId);
  }

  testMCPServerConnectionFromForm() {
    return window.McpSettingsPanel.testMCPServerConnectionFromForm(this);
  }

  // Helper method to escape HTML
  escapeHtml(text) {
    if (typeof text !== 'string') return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }

  // Set global dragging behavior for all tracks
  setGlobalDragging(enabled) {
    this.globalDraggingEnabled = enabled;
    console.log(`🎯 Global track dragging ${enabled ? 'enabled' : 'disabled'}`);

    // Notify NavigationManager about the setting change
    if (this.navigationManager) {
      this.navigationManager.setGlobalDragging(enabled);
    }
  }

  setFeatureFilter(filterIdOrKey, checked) {
    const filterMap = window.WorkspaceActions.filters;
    const keyToToolbarId = Object.fromEntries(Object.entries(filterMap).map(([id, key]) => [key, id]));
    const normalizedId =
      typeof filterIdOrKey === 'string' && filterIdOrKey.startsWith('sidebarShow')
        ? filterIdOrKey.replace(/^sidebarShow/, 'show')
        : filterIdOrKey;
    const toolbarId = filterMap[normalizedId] ? normalizedId : keyToToolbarId[filterIdOrKey];
    if (!toolbarId) return false;

    return this.applyFeatureFilters([toolbarId], checked);
  }

  applyFeatureFilters(toolbarIds, checked) {
    const value = Boolean(checked);
    for (const toolbarId of toolbarIds) {
      const key = window.WorkspaceActions.filters[toolbarId];
      this.geneFilters[key] = value;
      this.featureVisibility[key] = value;
      this.syncToolbarFeatureFilter(toolbarId, value);
      this.syncSidebarFeatureFilter(toolbarId.replace(/^show/, 'sidebarShow'), value);
    }
    this.updateGeneDisplay();
    // Notify GenomeViewManager of filter change
    if (this.viewManager) {
      this.viewManager.onTrackSettingsChanged();
    }
    return true;
  }

  setupFeatureFilterListeners() {
    const toolbarFilters = Object.keys(window.WorkspaceActions.filters);
    const menu = document.getElementById('featureFilterCheckboxes');
    menu.addEventListener('beforetoggle', event => {
      if (event.newState !== 'open') return;
      // Plasmid maps have their own dynamically generated feature types.
      if (this.plasmidView?.active) {
        event.preventDefault();
        this.uiManager.openDisplayPanel('featuresSection');
        return;
      }
      for (const id of toolbarFilters) {
        this.syncToolbarFeatureFilter(id, this.geneFilters[window.WorkspaceActions.filters[id]]);
      }
    });
    document.getElementById('manageFeatureFilters').addEventListener('click', () => {
      menu.hidePopover();
      this.uiManager.openDisplayPanel('featuresSection');
    });

    document.querySelectorAll('#featuresSection [data-feature-visibility]').forEach(button => {
      button.addEventListener('click', () => {
        const visible = button.dataset.featureVisibility === 'all';
        if (this.plasmidView?.active) this.plasmidView.setFeatureVisibility(visible);
        else this.applyFeatureFilters(toolbarFilters, visible);
      });
    });

    const sidebarFilters = toolbarFilters.map(id => id.replace(/^show/, 'sidebarShow'));

    toolbarFilters.forEach(filterId => {
      document.getElementById(filterId)?.addEventListener('change', e => {
        this.setFeatureFilter(filterId, e.target.checked);
      });
    });

    sidebarFilters.forEach(filterId => {
      document.getElementById(filterId)?.addEventListener('change', e => {
        this.setFeatureFilter(filterId, e.target.checked);
      });
    });
  }

  setupIPC() {
    // Multi-window support: receive windowId from main process
    ipcRenderer.on('set-window-id', (event, windowId) => {
      this.windowId = windowId;
      console.log(`📋 [Window] Assigned windowId: ${windowId}`);
      // Pass windowId to MCPBridge if already initialized
      if (this.mcpBridge) {
        this.mcpBridge.setWindowId(windowId);
      }
      // Update document title to show windowId and loaded genome path
      this.updateAppTitle();
      this.initializeGenomeTabManager();
      if (this.genomeTabManager) {
        this.genomeTabManager.setWindowId(windowId);
      }
    });

    // Listen for MCP Server status updates
    ipcRenderer.on('mcp-server-status-changed', () => {
      console.log('🔄 Received mcp-server-status-changed from main process');
      this.updateMCPServerStatus();
    });

    // Keep genome window LLM/ChatBox settings in sync with Workspace ChatHost and other windows
    this._configSyncChain = Promise.resolve();
    ipcRenderer.on('workspace-chat:config-changed', (_event, payload = {}) => {
      // SkillService applies these preferences without resetting the active chat.
      if (payload?.type === 'skills-changed') return;
      this._configSyncChain = this._configSyncChain
        .then(async () => {
          if (typeof this.configManager?.loadConfig === 'function') {
            await this.configManager.loadConfig();
          }
          const llmConfig = this.chatManager?.llmConfigManager || this.llmConfigManager;
          if (typeof llmConfig?.loadConfiguration === 'function') {
            await llmConfig.loadConfiguration();
          }
          if (typeof this.chatManager?.chatBoxSettingsManager?.loadSettings === 'function') {
            await this.chatManager.chatBoxSettingsManager.loadSettings();
            this.chatManager.updateSettingsFromManager?.();
          }
          window.dispatchEvent(new CustomEvent('llmConfigurationChanged', { detail: payload?.detail || {} }));
          window.dispatchEvent(new CustomEvent('chatbox-settingsChanged', { detail: payload?.detail || {} }));
        })
        .catch(err => {
          console.warn('[GenomeBrowser] Failed to sync config update:', err.message);
        });
    });

    ipcRenderer.on('recent-genomes-changed', async (_event, recent) => {
      try {
        await this.configManager.waitForInit();
        this.configManager.rememberRecentFiles(recent);
        if (!this.fileManager.hasLoadedGenome()) await this.fileManager.setupRecentGenomes();
      } catch (error) {
        console.warn('Could not refresh recent genomes:', error.message);
      }
    });

    ipcRenderer.on('workspace-window-focus', (_event, focused) => {
      document.documentElement.toggleAttribute('data-window-inactive', !focused);
    });

    // Handle file opened from main process
    ipcRenderer.on('file-opened', async (event, filePath) => {
      await this.configManager.waitForInit();
      await this.fileManager.loadFile(filePath);
    });

    // Handle menu actions
    ipcRenderer.on('show-search', () => {
      this.navigationManager.showSearchModal();
    });

    ipcRenderer.on('show-goto', () => {
      this.navigationManager.showGotoModal();
    });

    // Handle panel management
    ipcRenderer.on('show-panel', (event, panelId) => {
      // The native Show Tracks Panel shortcut remains available while the map is open.
      if (panelId === 'tracksSection' && this.plasmidView?.active) this.plasmidView.setOpen(false);
      this.uiManager.showPanel(panelId);
    });

    ipcRenderer.on('toggle-command-palette', () => {
      this.workspaceActions?.toggleDialog?.();
    });

    ipcRenderer.on('toggle-plasmid-view', () => {
      this.plasmidView.toggle();
    });

    ipcRenderer.on('show-plasmid-analysis', () => {
      this.plasmidView.showAnalysis();
    });

    ipcRenderer.on('show-all-panels', () => {
      this.uiManager.showAllPanels();
    });

    // Handle plugin menu actions
    ipcRenderer.on('show-plugin-management', async () => {
      console.log('🧩 Plugin Management requested from main menu');
      const pluginManagementUI = await this.initializePluginManagementUI();
      if (pluginManagementUI) {
        pluginManagementUI.showPluginModal();
      }
    });

    ipcRenderer.on('show-plugin-marketplace', async () => {
      console.log('🛒 Plugin Marketplace requested from main menu');
      if (window.settingsCenter) {
        window.settingsCenter.open('tools.plugins', { tab: 'marketplace' });
        return;
      }
      const pluginManagementUI = await this.initializePluginManagementUI();
      if (pluginManagementUI) {
        pluginManagementUI.openPluginMarketplace();
      }
    });

    ipcRenderer.on('show-smart-execution-demo', () => {
      // Feature removed - no longer available
    });

    // Handle Resource Manager
    ipcRenderer.on('collect-resource-info', (event, { requestId }) => {
      ipcRenderer.send('resource-info-response', { requestId, resources: window.LoadedResourceSnapshot.collect(this) });
    });

    ipcRenderer.on('open-resource-manager', () => {
      this.openResourceManager();
    });

    ipcRenderer.on('configure-llms', () => {
      window.settingsCenter?.open('ai.providers');
    });

    ipcRenderer.on('configure-external-tools', () => {
      this.showExternalToolsModal();
    });

    ipcRenderer.on('citation-search', (_event, query) => {
      document.getElementById('searchInput').value = query;
      this.navigationManager.performSearch(query);
    });
    ipcRenderer.on('citation-structure', async (_event, { type, id }) => {
      try {
        const params = type === 'pdb' ? { pdbId: id } : { uniprotId: id };
        const result = await this.chatManager.openProteinViewer(params);
        if (!result.success) this.showNotification(result.error || result.message, 'error');
      } catch (error) {
        this.showNotification(error.message, 'error');
      }
    });

    ipcRenderer.on('open-action-reference', (event, id) => {
      if (id === 'diagnostics') window.actionReference.openDiagnostics();
      else window.actionReference.open({ id });
    });

    ipcRenderer.on('open-enzyme-browser', () => {
      this.showEnzymeBrowserModal();
    });

    ipcRenderer.on('open-dna-marker-browser', () => {
      this.showDNAMarkerBrowserModal();
    });

    ipcRenderer.on('open-gel-electrophoresis', () => {
      this.toolExecutor?.services.gel?.openGelWindow();
    });

    ipcRenderer.on('open-evo2', () => {
      if (!window.evo2UI) window.evo2UI = new window.Evo2UI(window.genomeBrowser);
      window.evo2UI.open();
    });

    ipcRenderer.on('configure-search', () => {
      this.navigationManager.showSearchSettingsModal();
    });

    ipcRenderer.on('open-performance-monitor', () => this.openPerformanceMonitor());
    ipcRenderer.on('open-console-logger', () => this.openConsoleLogger());

    ipcRenderer.on('mcp-settings', () => {
      window.settingsCenter?.open('ai.mcp');
    });

    ipcRenderer.on('multi-agent-settings', () => {
      window.settingsCenter?.open('ai.agents');
    });

    // Settings window (Cmd/Ctrl+, and Options > Settings…); an optional pane id deep-links
    ipcRenderer.on('open-settings', (_event, paneId) => {
      window.settingsCenter?.open(typeof paneId === 'string' ? paneId : null);
    });

    ipcRenderer.on('general-settings', () => {
      window.settingsCenter?.open('general.appearance');
    });

    // Handle ChatBox settings
    ipcRenderer.on('chatbox-settings', () => {
      console.log('📱 ChatBox Settings requested from main menu');
      // Dispatch event to trigger settings modal
      window.dispatchEvent(new CustomEvent('chatbox-settings'));
    });

    // Evolution interface is now handled as a separate window
    // No IPC handler needed - menu action creates new window directly

    // Handle Edit menu actions
    ipcRenderer.on('menu-copy', () => {
      this.handleMenuCopy();
    });

    ipcRenderer.on('menu-paste', () => {
      this.handleMenuPaste();
    });

    ipcRenderer.on('menu-select-all', () => {
      this.handleMenuSelectAll();
    });

    // Handle Action menu items
    ipcRenderer.on('action-copy-sequence', () => {
      if (window.actionManager) {
        window.actionManager.dispatchEdit('copy');
      } else {
        this.showNotification(this.sequenceEditing?.queueUnavailable() || 'Action system not initialized', 'error');
      }
    });

    ipcRenderer.on('action-copy-reverse-complement-sequence', () => {
      if (this.sequenceUtils && this.currentSequence && Object.keys(this.currentSequence).length > 0) {
        this.sequenceUtils.copySequence({ reverseComplement: true });
      } else {
        this.showNotification('No sequence to copy', 'error');
      }
    });

    ipcRenderer.on('action-cut-sequence', () => {
      if (window.actionManager) {
        window.actionManager.dispatchEdit('cut');
      } else {
        this.showNotification(this.sequenceEditing?.queueUnavailable() || 'Action system not initialized', 'error');
      }
    });

    ipcRenderer.on('action-paste-sequence', () => {
      if (window.actionManager) {
        window.actionManager.dispatchEdit('paste');
      } else {
        this.showNotification(this.sequenceEditing?.queueUnavailable() || 'Action system not initialized', 'error');
      }
    });

    ipcRenderer.on('action-paste-sequence-reverse', () => {
      if (window.actionManager) {
        window.actionManager.dispatchEdit('paste', true);
      } else {
        this.showNotification(this.sequenceEditing?.queueUnavailable() || 'Action system not initialized', 'error');
      }
    });

    ipcRenderer.on('action-delete-sequence', () => {
      if (window.actionManager) {
        window.actionManager.dispatchEdit('delete');
      } else {
        this.showNotification(this.sequenceEditing?.queueUnavailable() || 'Action system not initialized', 'error');
      }
    });

    ipcRenderer.on('action-insert-sequence', () => {
      if (window.actionManager) {
        window.actionManager.dispatchEdit('insert');
      } else {
        this.showNotification(this.sequenceEditing?.queueUnavailable() || 'Action system not initialized', 'error');
      }
    });

    ipcRenderer.on('action-insert-sequence-reverse', () => {
      if (window.actionManager) {
        window.actionManager.dispatchEdit('insert', true);
      } else {
        this.showNotification(this.sequenceEditing?.queueUnavailable() || 'Action system not initialized', 'error');
      }
    });

    ipcRenderer.on('show-action-list', () => {
      if (window.actionManager) {
        window.actionManager.showActionList();
      } else {
        this.showNotification(this.sequenceEditing?.queueUnavailable() || 'Action system not initialized', 'error');
      }
    });

    ipcRenderer.on('execute-all-actions', () => {
      if (window.actionManager) {
        window.actionManager.executeAllActions();
      } else {
        this.showNotification(this.sequenceEditing?.queueUnavailable() || 'Action system not initialized', 'error');
      }
    });

    ipcRenderer.on('create-checkpoint', () => {
      if (window.checkpointManager) {
        window.checkpointManager.createManualCheckpoint();
      } else {
        this.showNotification('Checkpoint system not initialized', 'error');
      }
    });

    ipcRenderer.on('rollback-checkpoint', () => {
      if (window.checkpointManager) {
        window.checkpointManager.showCheckpointList();
      } else {
        this.showNotification('Checkpoint system not initialized', 'error');
      }
    });

    // Handle file status check from Project Manager
    ipcRenderer.on('check-file-status', () => {
      const hasOpenFile = this.currentFile !== null || this.loadedFiles.length > 0;
      ipcRenderer.send('main-window-status-response', hasOpenFile);
    });

    // Handle file loading from Project Manager / new genome tab
    ipcRenderer.on('load-file', async (event, filePath, options = {}) => {
      console.log('🎯 Main window received load-file event with path:', filePath);
      if (this.fileManager) {
        await this.configManager?.waitForInit?.();
        console.log('📂 Calling fileManager.loadFile with path:', filePath);
        if (options?.openPlasmidView) {
          await this.fileManager.loadPlasmidFile(filePath);
        } else {
          await this.fileManager.loadFile(filePath);
        }
        if (typeof options?.projectId === 'string' && options.projectId) {
          this.chatManager?.pluginManager?.trackPresets?.setViewProject?.(options.projectId);
        }
      } else {
        console.error('❌ FileManager not available in main window');
      }
    });

    // Handle project management from main menu
    ipcRenderer.on('open-project-file', async (event, filePath) => {
      try {
        const manager = await this.openProjectManagerWindow();
        await manager.projectManagerWindow.loadProjectFromFile(filePath);
      } catch (error) {
        this.showNotification(`Unable to open project: ${error.message}`, 'error');
      }
    });

    ipcRenderer.on('save-current-project', async () => {
      console.log('💾 Save current project requested');
      try {
        // Open the project manager and trigger saving the current project
        const projectManagerWindow = await this.openProjectManagerWindow();
        if (projectManagerWindow && projectManagerWindow.projectManagerWindow) {
          await projectManagerWindow.projectManagerWindow.saveCurrentProject();
        } else {
          this.showNotification('Please open Project Manager to save current project', 'warning');
        }
      } catch (error) {
        console.error('Error saving current project:', error);
        this.showNotification('Failed to save current project', 'error');
      }
    });

    ipcRenderer.on('save-project-as', async () => {
      console.log('💾 Save project as requested');
      try {
        // Open the project manager and trigger the Save As operation
        const projectManagerWindow = await this.openProjectManagerWindow();
        if (projectManagerWindow && projectManagerWindow.projectManagerWindow) {
          await projectManagerWindow.projectManagerWindow.saveProjectAs();
        } else {
          this.showNotification('Please open Project Manager to save project', 'warning');
        }
      } catch (error) {
        console.error('Error saving project as:', error);
        this.showNotification('Failed to save project', 'error');
      }
    });

    ipcRenderer.on('export-project-xml', async () => {
      console.log('📤 Export project as XML requested');
      try {
        // Open the project manager and trigger the XML export operation
        const projectManagerWindow = await this.openProjectManagerWindow();
        if (projectManagerWindow && projectManagerWindow.projectManagerWindow) {
          await projectManagerWindow.projectManagerWindow.saveCurrentProjectAsXML();
        } else {
          this.showNotification('Please open Project Manager to export project as XML', 'warning');
        }
      } catch (error) {
        console.error('Error exporting project as XML:', error);
        this.showNotification('Failed to export project as XML', 'error');
      }
    });

    ipcRenderer.on('open-recent-project', async (event, project) => {
      console.log('📂 Opening recent project:', project);
      try {
        // Check if the project file exists
        if (project.filePath) {
          // Open the project manager window if not already open
          const projectManagerWindow = await this.openProjectManagerWindow();

          if (projectManagerWindow && projectManagerWindow.projectManagerWindow) {
            // Load the project from the file
            await projectManagerWindow.projectManagerWindow.loadProjectFromFile(project.filePath);
            this.updateStatus(`Opening project: ${project.name}`, {
              highlight: true,
              color: '#3b82f6',
              duration: 3000,
              restore: true,
            });
          } else {
            this.showNotification('Failed to open Project Manager window', 'error');
          }
        } else {
          this.showNotification('Project file path not found', 'warning');
        }
      } catch (error) {
        console.error('Error opening recent project:', error);
        this.showNotification(`Failed to open project: ${error.message}`, 'error');
      }
    });

    ipcRenderer.on('clear-recent-projects', async () => {
      console.log('🗑️ Clear recent projects requested');
      try {
        const projectManagerWindow = await this.openProjectManagerWindow();

        if (projectManagerWindow && projectManagerWindow.projectManagerWindow) {
          // Clear recent projects in ProjectManager
          await projectManagerWindow.projectManagerWindow.clearRecentProjects();
          this.updateStatus('Requested recent-project list clearing', {
            highlight: true,
            color: '#3b82f6',
            duration: 3000,
            restore: true,
          });
        } else {
          this.showNotification('Failed to open Project Manager window', 'warning');
        }
      } catch (error) {
        console.error('Error clearing recent projects:', error);
        this.showNotification('Failed to clear recent projects', 'error');
      }
    });

    // Handle main menu Load File actions
    ipcRenderer.on('menu-load-genome', () => {
      this.fileManager.openSpecificFileType('genome');
    });
    ipcRenderer.on('menu-load-plasmid', () => {
      this.fileManager.openSpecificFileType('plasmid');
    });
    ipcRenderer.on('menu-load-annotation-merge', () => {
      this.fileManager.openSpecificFileType('annotation', { mergeWithExisting: true });
    });
    ipcRenderer.on('menu-load-annotation-new', () => {
      this.fileManager.openSpecificFileType('annotation', { mergeWithExisting: false });
    });
    ipcRenderer.on('menu-load-variant', () => {
      this.fileManager.openSpecificFileType('variant');
    });
    ipcRenderer.on('menu-load-reads', () => {
      this.fileManager.openSpecificFileType('reads');
    });
    ipcRenderer.on('menu-load-wig', () => {
      this.fileManager.openSpecificFileType('tracks');
    });
    ipcRenderer.on('menu-load-operon', () => {
      this.fileManager.openSpecificFileType('operon');
    });
    ipcRenderer.on('menu-load-blast', () => {
      this.fileManager.openSpecificFileType('blast');
    });
    ipcRenderer.on('menu-load-any', () => {
      this.fileManager.openSpecificFileType('any');
    });

    // Handle main menu Export As actions
    ipcRenderer.on('menu-export-fasta', () => {
      this.exportManager.exportAsFasta();
    });
    ipcRenderer.on('menu-export-genbank', () => {
      this.exportManager.exportAsGenBank();
    });
    ipcRenderer.on('menu-export-plasmid-genbank', () => {
      void this.plasmidView.saveGenBank();
    });
    ipcRenderer.on('menu-export-plasmid-svg', () => {
      void this.plasmidView.exportSvg();
    });
    ipcRenderer.on('menu-export-plasmid-png', () => {
      void this.plasmidView.exportPng();
    });
    ipcRenderer.on('menu-export-cds', () => {
      this.exportManager.exportCDSAsFasta();
    });
    ipcRenderer.on('menu-export-protein', () => {
      this.exportManager.exportProteinAsFasta();
    });
    ipcRenderer.on('menu-export-gff', () => {
      this.exportManager.exportAsGFF();
    });
    ipcRenderer.on('menu-export-bed', () => {
      this.exportManager.exportAsBED();
    });
    ipcRenderer.on('menu-export-current-view', () => {
      this.exportManager.exportCurrentViewAsFasta();
    });
    ipcRenderer.on('menu-capture-full-screenshot', () => {
      this.screenshotManager.captureFullApplicationScreenshot();
    });
    ipcRenderer.on('menu-capture-current-view-snapshot', () => {
      this.screenshotManager.captureCurrentViewSnapshot();
    });
    ipcRenderer.on('menu-export-configure', () => {
      this.exportManager.showExportConfigDialog();
    });

    // Handle MCP tool calls for action functions and utility functions
    ipcRenderer.on('mcp-tool-call', async (event, data) => {
      // InternalMCPServer is the authoritative handler whenever it is
      // available. Both listeners receive the same IPC event, so the legacy
      // fallback must not execute or respond in parallel.
      if (this.internalMCPServer) return;
      console.log('🔧 MCP tool call received:', {
        method: data?.method,
        parameterKeys: Object.keys(data?.parameters || {}).filter(
          key => !['approvalToken', '__executionContext'].includes(key)
        ),
      });

      try {
        const { requestId, method, parameters } = data;

        // Check if this is an action function call
        if (method && method.startsWith('action_')) {
          const actionFunctionName = method.substring(7); // Remove 'action_' prefix

          if (this.actionManager) {
            const result = await this.actionManager.executeActionFunction(actionFunctionName, parameters);

            // Send success response
            ipcRenderer.send('mcp-tool-response', {
              requestId,
              success: true,
              result,
            });
          } else {
            // Send error response
            ipcRenderer.send('mcp-tool-response', {
              requestId,
              success: false,
              error: 'ActionManager not available',
            });
          }
        } else if (method === 'codexomics_chat') {
          // Check if this is a codexomics_chat agent call
          try {
            const chatManager = window.genomeBrowser?.chatManager || window.chatManager;
            if (!chatManager) {
              throw new Error('ChatManager not available for agent mode');
            }

            const result = await chatManager.processAgentPrompt(parameters.prompt, {
              activateMultiAgent: parameters.activate_multi_agent || false,
              context: parameters.context || {},
            });

            ipcRenderer.send('mcp-tool-response', {
              requestId,
              success: result.success,
              result,
            });
          } catch (error) {
            ipcRenderer.send('mcp-tool-response', {
              requestId,
              success: false,
              error: error.message,
            });
          }
        } else if (method && method.startsWith('utility_')) {
          // Check if this is a utility function call
          const utilityFunctionName = method.substring(8); // Remove 'utility_' prefix
          console.log(`📥 [Renderer] Executing utility tool: ${utilityFunctionName}`);

          let result;

          switch (utilityFunctionName) {
            case 'download_internet_file':
              // Call the IPC handler for downloading files
              if (window.electronAPI && window.electronAPI.downloadInternetFile) {
                result = await window.electronAPI.downloadInternetFile(parameters);
              } else {
                throw new Error('electronAPI.downloadInternetFile not available');
              }
              break;

            case 'view_markdown_file':
              // Call the IPC handler for opening markdown viewer
              if (window.electronAPI && window.electronAPI.openMarkdownViewer) {
                result = await window.electronAPI.openMarkdownViewer(parameters);
              } else {
                throw new Error('electronAPI.openMarkdownViewer not available');
              }
              break;

            default:
              throw new Error(`Unknown utility function: ${utilityFunctionName}`);
          }

          // Send success response
          ipcRenderer.send('mcp-tool-response', {
            requestId,
            success: true,
            result,
          });
        } else {
          // Everything else belongs to InternalMCPServer. This listener only runs
          // while it does not exist, so nothing else will answer: reply now rather
          // than leave the MCP client waiting for its timeout.
          ipcRenderer.send('mcp-tool-response', {
            requestId,
            success: false,
            error: `CodeXomics is not ready to run ${method}: its internal MCP handler has not started. Retry shortly.`,
          });
        }
      } catch (error) {
        console.error('Error handling MCP tool call:', error);

        // Send error response
        ipcRenderer.send('mcp-tool-response', {
          requestId: data.requestId,
          success: false,
          error: error.message,
        });
      }
    });

    // Handle notifications from main process
    ipcRenderer.on('show-notification', (event, notificationData) => {
      console.log('📢 Received notification from main process:', notificationData);

      if (notificationData && notificationData.title && notificationData.message) {
        const { type = 'info', title, message } = notificationData;

        // Use the existing notification system
        this.showNotification(`${title}: ${message}`, type);
      }
    });
  }

  // Refresh the current view (used by GenomeViewManager for state restoration)
  refreshCurrentView() {
    if (this.currentChromosome && this.currentSequence && this.currentSequence[this.currentChromosome]) {
      console.log(`Refreshing view for chromosome: ${this.currentChromosome}`);
      this.displayGenomeView(this.currentChromosome, this.currentSequence[this.currentChromosome]);
    } else {
      console.log('No current chromosome/sequence to refresh');
    }
  }

  /**
   * Run `build` with currentPosition temporarily set to `position`, restoring
   * the live value as soon as it returns. Only the synchronous part runs pinned:
   * nothing else can move the view during it, so the restore is exact. When the
   * position has not moved (every render outside a live drag) this is a no-op.
   */
  withViewPosition(position, build) {
    const live = this.currentPosition;
    if (!live || (live.start === position.start && live.end === position.end)) return build();
    this.currentPosition = { start: position.start, end: position.end };
    try {
      return build();
    } finally {
      this.currentPosition = live;
    }
  }

  // Build one track for the region the current render started with. Async
  // builders (reads) capture their viewport before their first await.
  createTrackAtPosition(position, trackType, chromosome, sequence, tracksToShow, signal) {
    return this.withViewPosition(position, () =>
      this.createTrackByType(trackType, chromosome, sequence, tracksToShow, signal)
    );
  }

  // Helper method to create tracks by type
  async createTrackByType(trackType, chromosome, sequence, tracksToShow, signal) {
    console.log(`🔧 [DEBUG] [createTrackByType] Called for trackType: ${trackType}`);
    // Skip if track is not visible
    const visibleTrackName = trackType === 'wigTracks' ? 'wigTracks' : trackType;
    console.log(
      `🔧 [DEBUG] [createTrackByType] Checking if ${visibleTrackName} is in visibleTracks:`,
      Array.from(this.visibleTracks)
    );
    if (!this.visibleTracks.has(visibleTrackName)) {
      console.log(`🔧 [DEBUG] [createTrackByType] Skipping ${trackType} - not visible`);
      return;
    }
    console.log(`🔧 [DEBUG] [createTrackByType] Creating ${trackType} track`);

    // Skip 'sequence' as it's handled by the bottom sequence panel, not as a regular track
    if (trackType === 'sequence') {
      return;
    }

    let trackElement = null;

    switch (trackType) {
      case 'genes':
        // Gene track (only if annotations exist)
        if (this.currentAnnotations && this.currentAnnotations[chromosome]) {
          trackElement = this.trackRenderer.createGeneTrack(chromosome);
        }
        break;

      case 'gc':
        if (window.generalSettingsManager?.settings?.enableGCContent === false) return;
        // GC Content track
        trackElement = this.trackRenderer.createGCTrack(chromosome, sequence);
        break;

      case 'variants':
        // Variants track (show even without data)
        trackElement = this.trackRenderer.createVariantTrack(chromosome);
        break;

      case 'reads':
        // Aligned reads track (async)
        trackElement = await this.trackRenderer.createReadsTrack(chromosome, signal);
        break;

      case 'wigTracks':
        // WIG tracks (show even without data)
        trackElement = this.trackRenderer.createWIGTrack(chromosome);
        break;

      case 'proteins':
        // Protein track (only if we have CDS annotations)
        if (this.currentAnnotations && this.currentAnnotations[chromosome]) {
          trackElement = this.trackRenderer.createProteinTrack(chromosome);
        }
        break;

      case 'primers':
        // Primer visualization track
        trackElement = this.trackRenderer.createPrimerTrack(chromosome);
        break;

      case 'actions':
        // Actions track (show even without data)
        trackElement = this.trackRenderer.createActionsTrack(chromosome);
        break;

      case 'sequenceLine':
        // Single-line sequence track
        trackElement = this.trackRenderer.createSequenceLineTrack(chromosome, sequence);
        break;

      case 'blast':
        // Blast results track
        trackElement = this.trackRenderer.createBlastTrack(chromosome);
        break;

      default:
        if (trackType.startsWith('annotation_')) {
          const trackId = trackType.substring(11);
          const annotationTrack = this.annotationTracks?.find(t => t.id === trackId);
          if (annotationTrack && annotationTrack.visible) {
            trackElement = this.trackRenderer.createAnnotationTrack(chromosome, annotationTrack);
          }
        } else {
          console.warn(`Unknown track type: ${trackType}`);
          return;
        }
        break;
    }

    if (trackElement) {
      tracksToShow.push({ element: trackElement, type: trackType });
    }
  }

  // Core genome display method
  async displayGenomeView(chromosome, sequence) {
    window.actionReference?.refreshSourceContext?.();
    this.plasmidView?.refresh();
    this.directEditorController?.syncUI?.();
    this.uiManager.updateSequencePanelLayout();
    this.genomeViewRenderController?.abort();
    const controller = new AbortController();
    this.genomeViewRenderController = controller;
    const { signal } = controller;

    // Every track in one render must describe the same region. The reads track
    // awaits I/O, and a live drag keeps moving currentPosition while it waits,
    // so the tracks built after that await would otherwise be drawn for a
    // different region than the ones built before it. Pin the region this
    // render started with for each track's synchronous build (see
    // createTrackAtPosition) and record it once the new DOM is in place.
    const renderPosition = { start: this.currentPosition.start, end: this.currentPosition.end };

    try {
      this.navigationManager?.cancelAlignedReadsRedraw();
      if (this.plasmidView?.active) {
        this.handleBottomSequencePanel(chromosome, sequence);
        this.populateSidebarTracks();
        this.updateTrackVisibilityUI();
        this.highlightManager?.renderHighlights();
        return;
      }
      // Create EcoCyc-like studio view
      const container = document.getElementById('genomeViewer');

      // Show and update the navigation bar
      this.genomeNavigationBar.show(chromosome, sequence.length);

      // PRESERVE TRACK HEIGHTS AND HEADER STATES before clearing container
      this.trackRenderer.saveHeaderStates();

      const preservedHeights = new Map();
      const trackTypeMapping = {
        gene: 'genes',
        gc: 'gc',
        variant: 'variants',
        reads: 'reads',
        read: 'reads',
        primer: 'primers',
        proteins: 'proteins',
        protein: 'proteins',
        wig: 'wigTracks', // Add WIG tracks to preservation mapping
        wigTracks: 'wigTracks',
        actions: 'actions', // Add actions track to preservation mapping
        action: 'actions',
        blast: 'blast', // Add blast track to preservation mapping
        // Remove 'sequence' since it's now handled as bottom panel, not a regular track
      };

      const existingTracks = container.querySelectorAll('[class*="-track"]');
      console.log('[displayGenomeView] Existing tracks found for height preservation:', existingTracks.length);
      existingTracks.forEach(track => {
        const trackContent = track.querySelector('.track-content');
        // A track that sizes itself to its content (the primer track) recomputes
        // its height for every view, so carrying the old one over would clip or
        // pad the redraw. Dragging the resize handle clears the marker and hands
        // control back to this preservation path.
        if (trackContent?.dataset.autoHeight === 'true') return;
        if (trackContent && trackContent.style.height && trackContent.style.height !== '') {
          let baseType = null;
          for (const cls of track.classList) {
            if (cls.endsWith('-track') && !cls.startsWith('track-splitter')) {
              // Ensure it's a main track div
              baseType = cls.replace('-track', '');
              break;
            }
          }
          if (baseType) {
            const mappedType = trackTypeMapping[baseType];
            if (mappedType) {
              preservedHeights.set(mappedType, trackContent.style.height);
              console.log(
                `[displayGenomeView] Preserving height for ${mappedType} (from class ${baseType}-track): ${trackContent.style.height}`
              );
            } else {
              console.warn(
                `[displayGenomeView] No mapping found for base track type: ${baseType} from classList:`,
                track.classList
              );
            }
          } else {
            // console.log('[displayGenomeView] Could not determine baseType for track:', track.className);
          }
        } else if (trackContent) {
          // console.log('[displayGenomeView] No style.height to preserve for track (or height is empty string):', track.className, 'Height:', trackContent.style.height);
        }
      });
      console.log('[displayGenomeView] Preserved heights map:', preservedHeights);

      // Show navigation controls
      document.getElementById('genomeNavigation').style.display = 'block';

      // Create CodeXomics container
      const browserContainer = document.createElement('div');
      browserContainer.className = 'genome-browser-container';

      // Collect all tracks to be displayed in view-specific order
      const tracksToShow = [];

      // Get current view's track order from GenomeViewManager
      const currentViewState = this.viewManager && this.viewManager.getCurrentViewState();
      let currentViewOrder;

      if (
        currentViewState &&
        currentViewState.trackOrder &&
        Array.isArray(currentViewState.trackOrder) &&
        currentViewState.trackOrder.length > 0
      ) {
        currentViewOrder = currentViewState.trackOrder;
        console.log('[displayGenomeView] Using saved view track order:', currentViewOrder);
      } else {
        // If no saved order, try to get current DOM order first
        const domOrder = this.viewManager ? this.viewManager.getTrackOrder() : [];
        if (domOrder && domOrder.length > 0) {
          currentViewOrder = domOrder;
          console.log('[displayGenomeView] Using current DOM track order:', currentViewOrder);
        } else {
          currentViewOrder = [
            'genes',
            'primers',
            'gc',
            'variants',
            'reads',
            'wigTracks',
            'proteins',
            'sequenceLine',
            'actions',
          ];
          console.log('[displayGenomeView] Using default track order:', currentViewOrder);
        }
      }

      console.log('[displayGenomeView] Current view state available:', !!currentViewState);

      // Create tracks according to the tab's specific order
      for (const trackType of currentViewOrder) {
        await this.createTrackAtPosition(renderPosition, trackType, chromosome, sequence, tracksToShow, signal);
        signal.throwIfAborted();
      }

      // Also create any visible tracks that aren't in the saved order (for backward compatibility)
      const defaultOrder = [
        'genes',
        'gc',
        'variants',
        'reads',
        'wigTracks',
        'proteins',
        'primers',
        'sequenceLine',
        'actions',
        'blast',
      ];
      for (const trackType of defaultOrder) {
        if (!currentViewOrder.includes(trackType)) {
          await this.createTrackAtPosition(renderPosition, trackType, chromosome, sequence, tracksToShow, signal);
          signal.throwIfAborted();
        }
      }

      // Create separate tracks for each annotation track
      if (this.annotationTracks && this.annotationTracks.length > 0) {
        for (const annotationTrack of this.annotationTracks) {
          if (annotationTrack.visible && !currentViewOrder.includes(`annotation_${annotationTrack.id}`)) {
            const trackElement = this.withViewPosition(renderPosition, () =>
              this.trackRenderer.createAnnotationTrack(chromosome, annotationTrack)
            );
            if (trackElement) {
              tracksToShow.push({ element: trackElement, type: `annotation_${annotationTrack.id}` });
            }
          }
        }
      }

      // Always-present "secondary ruler" decoupled from any data track. Rendered
      // as the first child so the viewport coordinate axis stays visible and
      // aligned even when no Genes & Features track exists (e.g. FASTA files).
      const coordinateRulerBar = this.trackRenderer.createCoordinateRulerBar(chromosome);
      browserContainer.appendChild(coordinateRulerBar);

      // Add tracks without splitters, but make them draggable and resizable
      tracksToShow.forEach((track, index) => {
        // Add the track
        browserContainer.appendChild(track.element);

        // RESTORE PRESERVED HEIGHT if it exists
        const trackContent = track.element.querySelector('.track-content');
        const typeToRestore = track.type;
        if (trackContent) {
          if (preservedHeights.has(typeToRestore)) {
            const heightToRestore = preservedHeights.get(typeToRestore);
            trackContent.style.height = heightToRestore;
            console.log(`[displayGenomeView] Restored session height for ${typeToRestore}: ${heightToRestore}`);
          } else {
            // Restore SAVED HEIGHT from TrackStateManager (view-specific persistence)
            const savedHeight = this.trackStateManager.getTrackSize(typeToRestore);
            if (savedHeight) {
              trackContent.style.height = savedHeight;
              console.log(`[displayGenomeView] Restored persistent height for ${typeToRestore}: ${savedHeight}`);
            }
          }
        }

        // Make tracks draggable for reordering and add resize handle
        this.makeTrackDraggable(track.element, track.type);
        this.addTrackResizeHandle(track.element, track.type);
      });

      container.replaceChildren(browserContainer);
      markGenomeStartup('first-tracks');
      // The region the on-screen tracks were drawn for. A live drag keeps
      // panning while a render is in flight; NavigationManager offsets the new
      // DOM by the difference between this and the current position.
      this.lastRenderedPosition = renderPosition;
      this.genomeViewRenderSeq = (this.genomeViewRenderSeq || 0) + 1;

      // Apply saved track state (sizes) from previous sessions
      // Note: Track order is already applied during track creation
      this.trackStateManager.applyTrackSizes(browserContainer);

      // Render the docked sequence independently of the linear tracks.
      this.handleBottomSequencePanel(chromosome, sequence);

      // Notify reads manager of navigation change for cache management
      if (this.readsManager) {
        this.readsManager.onNavigationChange(chromosome, this.currentPosition.start, this.currentPosition.end);
      }

      // Dynamically populate/update the sidebar tracks based on actual loaded tracks
      this.populateSidebarTracks();
      this.updateTrackVisibilityUI();

      // Repaint persistent positional highlights over the freshly-built track
      // stack. displayGenomeView is the single redraw funnel, so this keeps
      // highlights aligned across every pan / zoom / navigate.
      this.highlightManager?.renderHighlights();
    } catch (error) {
      if (!signal.aborted) throw error;
    } finally {
      if (this.genomeViewRenderController === controller) {
        this.genomeViewRenderController = null;
      }
    }
  }

  // Setup the existing toggle button to work with new bottom sequence panel
  setupToggleButtonListener() {
    // Toggle button has been removed - no longer needed
    return;
  }

  createTrackSplitter(topTrackType, bottomTrackType) {
    return window.TrackLayoutControls.createTrackSplitter(this, topTrackType, bottomTrackType);
  }

  makeTrackSplitterResizable(splitter) {
    return window.TrackLayoutControls.makeTrackSplitterResizable(this, splitter);
  }

  makeTrackDraggable(trackElement, trackType) {
    return window.TrackLayoutControls.makeTrackDraggable(this, trackElement, trackType);
  }

  addTrackResizeHandle(trackElement, trackType) {
    return window.TrackLayoutControls.addTrackResizeHandle(this, trackElement, trackType);
  }

  makeResizeHandleResizable(resizeHandle, trackElement, trackType) {
    return window.TrackLayoutControls.makeResizeHandleResizable(this, resizeHandle, trackElement, trackType);
  }

  showDropIndicator(targetElement, mouseY) {
    return window.TrackLayoutControls.showDropIndicator(this, targetElement, mouseY);
  }

  hideDropIndicator(targetElement) {
    return window.TrackLayoutControls.hideDropIndicator(targetElement);
  }

  reorderTracks(draggedElement, targetElement, mouseY) {
    return window.TrackLayoutControls.reorderTracks(this, draggedElement, targetElement, mouseY);
  }

  updateTrackOrder() {
    return window.TrackLayoutControls.updateTrackOrder(this);
  }

  populateSidebarTracks() {
    return window.SidebarControls.populateSidebarTracks(this);
  }

  updateVisibleTracks() {
    return window.SidebarControls.updateVisibleTracks(this);
  }

  _doUpdateVisibleTracks() {
    return window.SidebarControls._doUpdateVisibleTracks(this);
  }

  updateVisibleTracksFromSidebar() {
    return window.SidebarControls.updateVisibleTracksFromSidebar(this);
  }

  _doUpdateVisibleTracksFromSidebar() {
    return window.SidebarControls._doUpdateVisibleTracksFromSidebar(this);
  }

  updateTrackVisibilityUI() {
    return window.SidebarControls.updateTrackVisibilityUI(this);
  }

  enableActionsTrack() {
    return window.SidebarControls.enableActionsTrack(this);
  }

  // Gene filter methods
  shouldShowGeneType(type) {
    const typeMap = {
      gene: 'genes',
      CDS: 'CDS',
      mRNA: 'mRNA',
      tRNA: 'tRNA',
      rRNA: 'rRNA',
      promoter: 'promoter',
      terminator: 'terminator',
      regulatory: 'regulatory',
      source: 'source', // Handle source features specially
      comment: 'other',
      note: 'other',
      other: 'other',
      misc_feature: 'misc_feature',
      repeat_region: 'repeat_region',
      BED_feature: 'bed_feature', // BED features have their own category
    };

    const filterKey = typeMap[type] || 'other';
    return this.geneFilters[filterKey];
  }

  detectOperons(annotations, chromosome) {
    return window.OperonDetails.detectOperons(this, annotations, chromosome);
  }

  mapOperonGenesToAnnotations(operon, annotations) {
    return window.OperonDetails.mapOperonGenesToAnnotations(operon, annotations);
  }

  generateOperonName(genes) {
    return window.OperonDetails.generateOperonName(this, genes);
  }

  findCommonPrefix(strings) {
    return window.OperonDetails.findCommonPrefix(strings);
  }

  assignOperonColor(operonName) {
    return window.OperonDetails.assignOperonColor(this, operonName);
  }

  getOperonLookupIndex(operons) {
    return window.OperonDetails.getOperonLookupIndex(this, operons);
  }

  getGeneOperonInfo(gene, operons) {
    return window.OperonDetails.getGeneOperonInfo(this, gene, operons);
  }

  updateGeneDisplay() {
    // Refresh the genome view if a file is loaded
    const currentChr = document.getElementById('chromosomeSelect').value;
    if (currentChr && this.currentSequence && this.currentSequence[currentChr]) {
      this.displayGenomeView(currentChr, this.currentSequence[currentChr]);
    }
  }

  syncSidebarFeatureFilter(sidebarId, checked) {
    const sidebarElement = document.getElementById(sidebarId);
    if (sidebarElement) {
      sidebarElement.checked = checked;
    }
  }

  syncToolbarFeatureFilter(toolbarId, checked) {
    const toolbarElement = document.getElementById(toolbarId);
    if (toolbarElement) {
      toolbarElement.checked = checked;
    }
  }

  // Delegate methods to modules
  updateFileInfo() {
    this.fileManager.updateFileInfo();
  }

  hideWelcomeScreen() {
    this.uiManager.hideWelcomeScreen();
  }

  /**
   * Wire the welcome screen drop zone. Dropped files are routed by extension
   * through the same FileManager entry points the open-file buttons use.
   */
  setupWelcomeDropZone() {
    const dropZone = document.getElementById('welcomeDropZone');
    if (!dropZone) return;

    dropZone.addEventListener('dragover', e => {
      e.preventDefault();
      e.stopPropagation();
      dropZone.classList.add('dragover');
    });

    dropZone.addEventListener('dragleave', () => {
      dropZone.classList.remove('dragover');
    });

    dropZone.addEventListener('drop', e => {
      e.preventDefault();
      e.stopPropagation();
      dropZone.classList.remove('dragover');
      const files = Array.from((e.dataTransfer && e.dataTransfer.files) || []);
      if (files.length > 0) {
        this.loadDroppedFiles(files);
      }
    });
  }

  /**
   * Resolve the filesystem path of a dropped File. Electron >= 32 removed
   * File.path in favor of webUtils.getPathForFile(); keep both so the drop
   * zone also works in environments where webUtils is unavailable.
   */
  getDroppedFilePath(file) {
    try {
      if (typeof require === 'function') {
        const { webUtils } = require('electron');
        if (webUtils && typeof webUtils.getPathForFile === 'function') {
          const filePath = webUtils.getPathForFile(file);
          if (filePath) return filePath;
        }
      }
    } catch (error) {
      console.warn('webUtils.getPathForFile failed, falling back to File.path:', error);
    }
    return file.path || '';
  }

  async loadDroppedFiles(files) {
    const filePaths = files.map(file => this.getDroppedFilePath(file)).filter(Boolean);
    if (filePaths.length === 0) {
      this.updateStatus('Could not resolve dropped file path(s)');
      this.showNotification('Could not resolve dropped file path(s)', 'warning');
      return;
    }

    // The permission broker only auto-grants dialog-picked paths; a drop is an
    // equally explicit user gesture, so request the read grant up front.
    const authorization = await ipcRenderer.invoke('authorize-file-drop', filePaths);
    if (!authorization?.success) {
      const errorMsg = `Dropped file not authorized: ${authorization?.error || 'unknown error'}`;
      this.updateStatus(errorMsg, 'error');
      this.showNotification(errorMsg, 'error');
      return;
    }

    try {
      if (filePaths.length > 1 && filePaths.every(FileManager.isQuantitativeTrackFile)) {
        await this.fileManager.loadMultipleWIGFiles(filePaths);
      } else {
        // FileManager.loadFile() routes genome/annotation/variant/reads/track files by extension
        for (const filePath of filePaths) {
          await this.fileManager.loadFile(filePath);
        }
      }
    } catch (error) {
      console.error('Error loading dropped files:', error);
      const errorMsg = `Failed to load dropped file: ${error.message}`;
      this.updateStatus(errorMsg, 'error');
      this.showNotification(errorMsg, 'error');
    }
  }

  updateStatus(message, options = {}) {
    this.uiManager.updateStatus(message, options);
  }

  showLoading(show) {
    this.uiManager.showLoading(show);
  }

  populateChromosomeSelect() {
    this.sequenceUtils.populateChromosomeSelect();
  }

  selectChromosome(chromosome) {
    this.sequenceUtils.selectChromosome(chromosome);
  }

  updateStatistics(chromosome, sequence) {
    this.sequenceUtils.updateStatistics(chromosome, sequence);
  }

  displayEnhancedSequence(chromosome, sequence) {
    this.sequenceUtils.displayEnhancedSequence(chromosome, sequence);
  }

  /**
   * Translation options for a feature of the loaded genome: its own
   * /transl_table, else the code the current chromosome is annotated with.
   * A CDS read from its first base starts on an initiation codon (Met).
   */
  getTranslationOptions(feature = null, chromosome = this.currentChromosome) {
    if (!window.GeneticCodes) return {};
    const table = window.GeneticCodes.forContext(feature, this.currentAnnotations?.[chromosome]);
    const codonStart = Number(this.getQualifierValue(feature?.qualifiers, 'codon_start')) || 1;
    return { geneticCode: table.id, cds: feature?.type === 'CDS' && codonStart === 1 };
  }

  translateDNA(dnaSequence, strand, feature = null) {
    // Use unified translation implementation
    if (window.UnifiedDNATranslation) {
      const result = window.UnifiedDNATranslation.strandBasedTranslateDNA(
        dnaSequence,
        strand,
        this.getTranslationOptions(feature)
      );
      return result;
    }

    // Fallback to sequenceUtils implementation
    return this.sequenceUtils.translateDNA(dnaSequence, strand, feature);
  }

  makeDraggable(element, chromosome) {
    this.navigationManager.makeDraggable(element, chromosome);
  }

  selectGene(gene, operonInfo) {
    return window.GeneSelection.selectGene(this, gene, operonInfo);
  }

  showGeneSelectionFeedback(gene) {
    return window.GeneSelection.showGeneSelectionFeedback(this, gene);
  }

  highlightSelectedGene(gene, resolvedGenesSettings) {
    return window.GeneSelection.highlightSelectedGene(this, gene, resolvedGenesSettings);
  }

  scrollBottomSequenceToGene(gene, mode) {
    return window.GeneSelection.scrollBottomSequenceToGene(this, gene, mode);
  }

  applyHighlightEffect(element, effect) {
    return window.GeneSelection.applyHighlightEffect(element, effect);
  }

  refreshGeneTrackIfNeeded() {
    return window.GeneSelection.refreshGeneTrackIfNeeded(this);
  }

  showGeneDetailsPanel(options) {
    return window.GeneSelection.showGeneDetailsPanel(this, options);
  }

  scheduleGeneDetailsPanelUpdate(gene, operonInfo) {
    return window.GeneSelection.scheduleGeneDetailsPanelUpdate(this, gene, operonInfo);
  }

  showPrimerDetailsPanel() {
    // Hide gene details panel — primers and genes are mutually exclusive
    const geneDetailsSection = document.getElementById('geneDetailsSection');
    if (geneDetailsSection) geneDetailsSection.style.display = 'none';

    const primerDetailsSection = document.getElementById('primerDetailsSection');
    if (primerDetailsSection) {
      primerDetailsSection.style.display = 'block';

      if (this.viewManager) {
        this.viewManager.updateCurrentViewSidebarPanel('geneDetailsSection', false, null);
        this.viewManager.updateCurrentViewSidebarPanel('primerDetailsSection', true, primerDetailsSection.innerHTML);
      }

      this.scrollSidebarToSection(primerDetailsSection, { automatic: true });
    }
  }

  showReadDetailsPanel() {
    const readDetailsSection = document.getElementById('readDetailsSection');
    if (readDetailsSection) {
      readDetailsSection.style.display = 'block';

      // Update view manager about sidebar panel state change
      if (this.viewManager) {
        this.viewManager.updateCurrentViewSidebarPanel('readDetailsSection', true, null);
      }

      // Scroll sidebar to bring read details section into view
      this.scrollSidebarToSection(readDetailsSection, { automatic: true });
    }
  }

  showVariantDetailsPanel() {
    const variantDetailsSection = document.getElementById('variantDetailsSection');
    if (variantDetailsSection) {
      variantDetailsSection.style.display = 'block';

      // Update view manager about sidebar panel state change
      if (this.viewManager) {
        const isReadMutation = Boolean(variantDetailsSection.querySelector('.read-mutation-title'));
        this.viewManager.updateCurrentViewSidebarPanel(
          'variantDetailsSection',
          true,
          isReadMutation ? null : variantDetailsSection.innerHTML
        );
      }

      // Scroll sidebar to bring variant details section into view
      this.scrollSidebarToSection(variantDetailsSection, { automatic: true });
    }
  }

  addUnifiedCitation(citationType, citationId, citationText) {
    return window.AnnotationCitations.addUnifiedCitation(this, citationType, citationId, citationText);
  }

  getCitationUrl(citationType, citationId) {
    return window.AnnotationCitations.getCitationUrl(citationType, citationId);
  }

  processUnifiedCitations(text) {
    return window.AnnotationCitations.processUnifiedCitations(this, text);
  }

  generateUnifiedCitationList() {
    return window.AnnotationCitations.generateUnifiedCitationList(this);
  }

  selectPrimer(primer) {
    this.clearGeneSelection();
    // Primers have their own selection state (they are oligos, not gene features).
    // selectedGene is also set so the shared highlight machinery keeps working.
    this.selectedPrimer = primer;
    this.selectedGene = { gene: primer, operonInfo: null };
    this.trackRenderer?.highlightSelectedPrimerElement?.(primer);
    if (this.trackRenderer?.getTrackSettings('genes')?.autoHighlightSequence !== false) {
      this.highlightGeneSequence(primer);
    }
    this.showPrimerSelectionFeedback(primer);
    this.populatePrimerDetails(primer);
    this.showPrimerDetailsPanel();
  }

  refreshSelectedPrimer(primer) {
    const selected = this.selectedPrimer;
    if (selected?.primerId !== primer.id) return;

    const { chromosome, start, end, strand } = selected;
    const sites = this.primerManager.getSitesForPrimer(primer, chromosome, { start, end });
    const site = sites.find(
      item => item.chromosome === chromosome && item.start === start && item.end === end && item.strand === strand
    );
    if (!site) {
      this.clearGeneSelection();
      return;
    }

    const updated = this.primerManager.toRenderableBindingSite(primer, site);
    this.selectedPrimer = updated;
    this.selectedGene = { gene: updated, operonInfo: null };
    this.populatePrimerDetails(updated);
    this.trackRenderer?.highlightSelectedPrimerElement?.(updated);
  }

  showPrimerSelectionFeedback(primer) {
    const primerName = primer.name || primer.qualifiers?.label || primer.qualifiers?.gene || 'Unnamed Primer';
    const message = `Selected primer: ${primerName}`;

    this.updateStatus(message, {
      highlight: true,
      color: '#10b981',
      duration: 3000,
      restore: true,
    });
  }

  /**
   * Populate the dedicated Primer Details sidebar panel. Rendering lives in
   * PrimerDetailsPanel so the oligo/tail/genome-window logic is testable; the
   * panel is always rebuilt from the primer object, never from saved HTML.
   */
  populatePrimerDetails(primer) {
    const content = document.getElementById('primerDetailsContent');
    if (!content || !primer || typeof PrimerDetailsPanel === 'undefined') return;

    if (!this.primerDetailsPanel) {
      this.primerDetailsPanel = new PrimerDetailsPanel(this);
    }
    const chromosome = primer.chromosome || document.getElementById('chromosomeSelect')?.value;
    this.primerDetailsPanel.render(content, primer, {
      chromosome,
      chromosomeSequence: this.currentSequence ? this.currentSequence[chromosome] : null,
    });
  }

  populateGeneDetails(gene, operonInfo) {
    return window.GeneDetailsPanel.populateGeneDetails(this, gene, operonInfo);
  }

  showAnnotationReviewCenter(changeSetId) {
    return window.GeneDetailsPanel.showAnnotationReviewCenter(this, changeSetId);
  }

  addGeneResearchReportButton(geneName, container) {
    return window.GeneDetailsPanel.addGeneResearchReportButton(this, geneName, container);
  }

  mergeDeepGeneResearchReport(geneName) {
    return window.GeneDetailsPanel.mergeDeepGeneResearchReport(this, geneName);
  }

  setupGeneDetailsTabs() {
    return window.GeneDetailsPanel.setupGeneDetailsTabs();
  }

  addGeneAttachment() {
    return window.GeneDetailsPanel.addGeneAttachment(this);
  }

  removeGeneAttachment(attachmentId, geneId) {
    return window.GeneDetailsPanel.removeGeneAttachment(this, attachmentId, geneId);
  }

  openGeneAttachment(attachmentId, geneId) {
    return window.GeneDetailsPanel.openGeneAttachment(this, attachmentId, geneId);
  }

  refreshGeneAttachments(geneId) {
    return window.GeneDetailsPanel.refreshGeneAttachments(this, geneId);
  }

  toggleGeneNotes() {
    return window.GeneDetailsPanel.toggleGeneNotes(this);
  }

  saveGeneNote(geneId) {
    return window.GeneDetailsPanel.saveGeneNote(this, geneId);
  }

  populateReadDetails(read, fileInfo) {
    return window.ReadDetailsPanel.populateReadDetails(this, read, fileInfo);
  }

  createReadSequencesSection(read) {
    return window.ReadDetailsPanel.createReadSequencesSection(this, read);
  }

  getReadAttributes(read) {
    return window.ReadDetailsPanel.getReadAttributes(this, read);
  }

  formatReadAttributeValue(key, value) {
    return window.ReadDetailsPanel.formatReadAttributeValue(this, key, value);
  }

  populateReadMutationDetails(read, mutation) {
    return window.ReadDetailsPanel.populateReadMutationDetails(this, read, mutation);
  }

  interpretSamFlags(flags) {
    return window.ReadDetailsPanel.interpretSamFlags(flags);
  }

  formatQualityPreview(quality, maxLength) {
    return window.ReadDetailsPanel.formatQualityPreview(quality, maxLength);
  }

  formatQualityWithLineNumbers(quality, startPosition) {
    return window.ReadDetailsPanel.formatQualityWithLineNumbers(this, quality, startPosition);
  }

  formatQualityFull(quality) {
    return window.ReadDetailsPanel.formatQualityFull(this, quality);
  }

  setupExpandableReadSequences(container, readName) {
    return window.ReadDetailsPanel.setupExpandableReadSequences(this, container, readName);
  }

  enhanceGeneAttributeWithLinks(attributeValue) {
    return window.GeneLinks.enhanceGeneAttributeWithLinks(attributeValue);
  }

  getGenePathwayInputs(gene, chromosome) {
    return window.GeneLinks.getGenePathwayInputs(this, gene, chromosome);
  }

  setupGenePathwayLookup(container, gene, chromosome) {
    return window.GeneLinks.setupGenePathwayLookup(this, container, gene, chromosome);
  }

  renderGenePathwayResults(container, pathways) {
    return window.GeneLinks.renderGenePathwayResults(this, container, pathways);
  }

  renderGeneSequences(container, gene, geneName, chromosome) {
    return window.GeneSequenceCards.renderGeneSequences(this, container, gene, geneName, chromosome);
  }

  appendGeneSequenceCard(...args) {
    return window.GeneSequenceCards.appendGeneSequenceCard(this, ...args);
  }

  copySpecificSequence(type, geneName, chromosome, gene, sequence) {
    return window.GeneSequenceCards.copySpecificSequence(this, type, geneName, chromosome, gene, sequence);
  }

  formatSequencePreview(sequence, maxLength) {
    return window.GeneSequenceCards.formatSequencePreview(this, sequence, maxLength);
  }

  formatSequenceFull(sequence) {
    return window.GeneSequenceCards.formatSequenceFull(this, sequence);
  }

  colorizeSequenceBases(sequence) {
    return window.GeneSequenceCards.colorizeSequenceBases(this, sequence);
  }

  highlightGeneSequence(gene) {
    return window.GeneSelection.highlightGeneSequence(this, gene);
  }

  updateCopyButtonState() {
    return window.GeneSelection.updateCopyButtonState(this);
  }

  showSelectionFeedback() {
    return window.GeneSelection.showSelectionFeedback(this);
  }

  clearSequenceHighlights() {
    return window.GeneSelection.clearSequenceHighlights();
  }

  zoomToGene() {
    return window.GeneSelection.zoomToGene(this);
  }

  // Zoom methods for LLM function calling
  zoomIn(factor = 2) {
    if (this.navigationManager) {
      return this.navigationManager.zoomIn(factor);
    }
    return { success: false, error: 'NavigationManager not available' };
  }

  zoomOut(factor = 2) {
    if (this.navigationManager) {
      return this.navigationManager.zoomOut(factor);
    }
    return { success: false, error: 'NavigationManager not available' };
  }

  copyGeneSequence() {
    if (!this.selectedGene) return;

    const currentChr = document.getElementById('chromosomeSelect').value;
    if (!currentChr || !this.currentSequence || !this.currentSequence[currentChr]) {
      const errorMessage = 'No sequence available to copy';
      if (this.uiManager) {
        this.uiManager.updateStatus(errorMessage);
      } else {
        const statusElement = document.getElementById('statusText');
        if (statusElement) {
          statusElement.textContent = errorMessage;
        }
      }
      return;
    }

    const gene = this.selectedGene.gene;
    const sequence = this.currentSequence[currentChr];
    const geneSequence = sequence.substring(gene.start - 1, gene.end); // Convert to 0-based indexing

    const geneName = gene.qualifiers?.gene || gene.qualifiers?.locus_tag || gene.type;
    const fastaHeader = `>${geneName} ${currentChr}:${gene.start}-${gene.end} (${gene.strand === -1 ? '-' : '+'} strand)`;
    const fastaContent = `${fastaHeader}\n${geneSequence}`;

    navigator.clipboard
      .writeText(fastaContent)
      .then(() => {
        const successMessage = `✅ Copied ${geneName} sequence (${geneSequence.length} bp) to clipboard`;
        if (this.uiManager) {
          this.uiManager.updateStatus(successMessage, {
            highlight: true,
            color: '#4CAF50',
            duration: 4000,
          });
        } else {
          const statusElement = document.getElementById('statusText');
          if (statusElement) {
            statusElement.textContent = successMessage;
            statusElement.style.color = '#4CAF50';
            statusElement.style.fontWeight = 'bold';
            setTimeout(() => {
              statusElement.style.color = '';
              statusElement.style.fontWeight = '';
            }, 4000);
          }
        }
      })
      .catch(err => {
        console.error('Failed to copy: ', err);
        this.showNotification('Failed to copy sequence to clipboard', 'error');
      });
  }

  /**
   * Get reverse complement of DNA sequence
   * Uses available reverse complement functions from the codebase
   */
  getReverseComplement(sequence) {
    // Try to use UnifiedSequenceProcessing if available
    if (window.UnifiedSequenceProcessing && window.UnifiedSequenceProcessing.reverseComplement) {
      const result = window.UnifiedSequenceProcessing.reverseComplement(sequence);
      return result.success ? result.sequence : this.fallbackReverseComplement(sequence);
    }

    // Try to use UnifiedDNATranslation if available
    if (window.UnifiedDNATranslation && window.UnifiedDNATranslation.reverseComplement) {
      return window.UnifiedDNATranslation.reverseComplement(sequence);
    }

    // Try to use MicrobeGenomicsFunctions if available
    if (window.MicrobeGenomicsFunctions && window.MicrobeGenomicsFunctions.reverseComplement) {
      return window.MicrobeGenomicsFunctions.reverseComplement(sequence);
    }

    // Fallback to simple implementation
    return this.fallbackReverseComplement(sequence);
  }

  /**
   * Fallback reverse complement implementation
   */
  fallbackReverseComplement(sequence) {
    return window.UnifiedSequenceProcessing.reverseComplement(sequence, { caseSensitive: true, validateInput: false })
      .sequence;
  }

  searchPDBStructures(geneName) {
    return window.GeneDetailsSettings.searchPDBStructures(this, geneName);
  }

  searchAlphaFoldStructures(geneName) {
    return window.GeneDetailsSettings.searchAlphaFoldStructures(this, geneName);
  }

  openDeepGeneResearch(geneName) {
    return window.GeneDetailsSettings.openDeepGeneResearch(this, geneName);
  }

  showGeneDetailSettings() {
    return window.GeneDetailsSettings.showGeneDetailSettings(this);
  }

  saveGeneDetailSettings() {
    return window.GeneDetailsSettings.saveGeneDetailSettings(this);
  }

  resetDeepGenePromptToDefault() {
    return window.GeneDetailsSettings.resetDeepGenePromptToDefault(this);
  }

  loadGeneDetailSettings() {
    return window.GeneDetailsSettings.loadGeneDetailSettings(this);
  }

  // Find gene in current annotations
  findGeneInAnnotations(geneName) {
    if (!this.currentAnnotations) {
      return null;
    }

    for (const annotations of Object.values(this.currentAnnotations)) {
      if (annotations && annotations.length) {
        const gene = annotations.find(
          g =>
            g.name === geneName ||
            g.gene === geneName ||
            g.locus_tag === geneName ||
            (g.qualifiers &&
              (this.getQualifierValue(g.qualifiers, 'gene') === geneName ||
                this.getQualifierValue(g.qualifiers, 'locus_tag') === geneName ||
                this.getQualifierValue(g.qualifiers, 'name') === geneName))
        );

        if (gene) {
          return gene;
        }
      }
    }

    return null;
  }

  searchProteinStructures(geneName) {
    return window.GeneDetailsSettings.searchProteinStructures(this, geneName);
  }

  standardizeOrganismName(organismName) {
    return window.OrganismDisplay.standardizeOrganismName(organismName);
  }

  getCurrentOrganismInfo() {
    return window.OrganismDisplay.getCurrentOrganismInfo(this);
  }

  clearGeneSelection(options) {
    return window.GeneSelection.clearGeneSelection(this, options);
  }

  editGeneAnnotation(annotation) {
    return window.GeneEditDialog.editGeneAnnotation(this, annotation);
  }

  initializeEditModalBehavior() {
    return window.GeneEditDialog.initializeEditModalBehavior();
  }

  populateEditModal(gene, qualifiersOnly) {
    return window.GeneEditDialog.populateEditModal(this, gene, qualifiersOnly);
  }

  populateAdditionalQualifiers(qualifiers) {
    return window.GeneEditDialog.populateAdditionalQualifiers(this, qualifiers);
  }

  addQualifierRow(key, value) {
    return window.GeneEditDialog.addQualifierRow(this, key, value);
  }

  setupEditModalEventListeners() {
    return window.GeneEditDialog.setupEditModalEventListeners(this);
  }

  handleAddQualifier() {
    return window.GeneEditDialog.handleAddQualifier(this);
  }

  handleCloseEditModal() {
    return window.GeneEditDialog.handleCloseEditModal(this);
  }

  handleSaveGeneEdit() {
    return window.GeneEditDialog.handleSaveGeneEdit(this);
  }

  collectEditFormData(gene, qualifiersOnly) {
    return window.GeneEditDialog.collectEditFormData(this, gene, qualifiersOnly);
  }

  updateGeneData(gene, formData) {
    return window.GeneEditDialog.updateGeneData(this, gene, formData);
  }

  refreshTrackDisplay() {
    return window.GeneEditDialog.refreshTrackDisplay(this);
  }

  selectRead(read, fileInfo) {
    return window.ReadSelection.selectRead(this, read, fileInfo);
  }

  selectMutation(read, mutation) {
    return window.ReadSelection.selectMutation(this, read, mutation);
  }

  selectReadById(readId) {
    return window.ReadSelection.selectReadById(this, readId);
  }

  showReadSelectionFeedback(read) {
    return window.ReadSelection.showReadSelectionFeedback(this, read);
  }

  highlightSelectedRead(read) {
    return window.ReadSelection.highlightSelectedRead(read);
  }

  clearReadSelection(hidePanel) {
    return window.ReadSelection.clearReadSelection(this, hidePanel);
  }

  scrollSidebarToSection(...args) {
    return window.ReadSelection.scrollSidebarToSection(this, ...args);
  }

  zoomToRead() {
    return window.ReadSelection.zoomToRead(this);
  }

  copyReadSequence() {
    return window.ReadSelection.copyReadSequence(this);
  }

  copyReadQuality() {
    return window.ReadSelection.copyReadQuality(this);
  }

  copySpecificReadSequence(type, readName) {
    return window.ReadSelection.copySpecificReadSequence(this, type, readName);
  }

  fallbackCopyToClipboard(text, description) {
    return window.ReadSelection.fallbackCopyToClipboard(this, text, description);
  }

  toggleReadSequence(button) {
    return window.ReadSelection.toggleReadSequence(button);
  }

  initializeUserFeatures() {
    return window.UserFeaturesPanel.initializeUserFeatures(this);
  }

  toggleAddFeaturesDropdown() {
    return window.UserFeaturesPanel.toggleAddFeaturesDropdown();
  }

  hideAddFeaturesDropdown() {
    return window.UserFeaturesPanel.hideAddFeaturesDropdown();
  }

  togglePrimerTrack() {
    return window.UserFeaturesPanel.togglePrimerTrack(this);
  }

  updatePrimerTrackButtonState(isVisible) {
    return window.UserFeaturesPanel.updatePrimerTrackButtonState(this, isVisible);
  }

  hidePrimersDropdown() {
    return window.UserFeaturesPanel.hidePrimersDropdown();
  }

  toggleActionsDropdown() {
    return window.UserFeaturesPanel.toggleActionsDropdown();
  }

  hideActionsDropdown() {
    return window.UserFeaturesPanel.hideActionsDropdown();
  }

  showAddFeatureModal(featureType) {
    return window.UserFeaturesPanel.showAddFeatureModal(this, featureType);
  }

  syncAddFeaturePanel() {
    return window.UserFeaturesPanel.syncAddFeaturePanel(this);
  }

  updatePrimerSequenceFieldVisibility(featureType) {
    return window.UserFeaturesPanel.updatePrimerSequenceFieldVisibility(featureType);
  }

  populateChromosomeSelectForFeature(selectElement) {
    return window.UserFeaturesPanel.populateChromosomeSelectForFeature(this, selectElement);
  }

  addUserFeature() {
    return window.UserFeaturesPanel.addUserFeature(this);
  }

  promptDeletePrimers() {
    return window.UserFeaturesPanel.promptDeletePrimers(this);
  }

  getPrimerAnnotations(chromosome) {
    return window.UserFeaturesPanel.getPrimerAnnotations(this, chromosome);
  }

  deletePrimerAnnotations(chromosome, predicate) {
    return window.UserFeaturesPanel.deletePrimerAnnotations(this, chromosome, predicate);
  }

  initializeSequenceSelection() {
    return window.SelectionControls.initializeSequenceSelection(this);
  }

  ensureCodonHoverStyles() {
    return window.SelectionControls.ensureCodonHoverStyles();
  }

  applyCodonHover(container, codons, markers) {
    return window.SelectionControls.applyCodonHover(this, container, codons, markers);
  }

  clearCodonHover(container) {
    return window.SelectionControls.clearCodonHover(this, container);
  }

  getSequencePosition(baseElement) {
    return window.SelectionControls.getSequencePosition(baseElement);
  }

  updateSequenceSelection(start, end) {
    return window.SelectionControls.updateSequenceSelection(this, start, end);
  }

  finalizeSequenceSelection(start, end) {
    return window.SelectionControls.finalizeSequenceSelection(this, start, end);
  }

  applyManualSequenceSelection(selection) {
    return window.SelectionControls.applyManualSequenceSelection(this, selection);
  }

  clearSequenceSelection() {
    return window.SelectionControls.clearSequenceSelection(this);
  }

  // Helper methods for ChatManager
  async search(query, caseSensitive = false) {
    return this.navigationManager.search(query, caseSensitive);
  }

  async getSequenceForRegion(chromosome, start, end) {
    const sequence = this.currentSequence[chromosome];
    if (!sequence) {
      throw new Error(`Chromosome ${chromosome} not loaded`);
    }

    return sequence.substring(start - 1, end);
  }

  async addUserDefinedFeature(feature) {
    const featureId = 'user_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);

    if (!this.userDefinedFeatures[feature.chromosome]) {
      this.userDefinedFeatures[feature.chromosome] = [];
    }

    const featureWithId = { ...feature, id: featureId, userDefined: true };
    this.userDefinedFeatures[feature.chromosome].push(featureWithId);

    if (!this.currentAnnotations) {
      this.currentAnnotations = {};
    }
    if (!this.currentAnnotations[feature.chromosome]) {
      this.currentAnnotations[feature.chromosome] = [];
    }
    this.currentAnnotations[feature.chromosome].push(featureWithId);

    // Refresh the display
    this.updateGeneDisplay();

    return featureId;
  }

  // MCP Integration helpers
  sendStateUpdate() {
    if (this.chatManager && this.chatManager.isConnected) {
      this.chatManager.sendStateUpdate({
        currentChromosome: this.currentChromosome,
        currentPosition: this.currentPosition,
        visibleTracks: Array.from(this.visibleTracks),
        sequenceLength: this.currentSequence[this.currentChromosome]?.length || 0,
      });
    }
  }

  sendNavigationUpdate() {
    if (this.chatManager && this.chatManager.isConnected) {
      this.chatManager.sendNavigationUpdate(this.currentChromosome, this.currentPosition);
    }
  }

  sendSearchResultsUpdate(results) {
    if (this.chatManager) {
      this.chatManager.sendSearchResults(results);
    }
  }

  handleBottomSequencePanel(chromosome, sequence) {
    return window.SequencePanels.handleBottomSequencePanel(this, chromosome, sequence);
  }

  getBottomSequencePanelHeight() {
    return window.SequencePanels.getBottomSequencePanelHeight(this);
  }

  saveBottomSequencePanelHeight(height) {
    return window.SequencePanels.saveBottomSequencePanelHeight(this, height);
  }

  createGCTrack(chromosome, sequence) {
    return window.SequencePanels.createGCTrack(this, chromosome, sequence);
  }

  createGCContentVisualization(sequence, settings) {
    return window.SequencePanels.createGCContentVisualization(this, sequence, settings);
  }

  interpolateColor(color1, color2, factor) {
    return window.SequencePanels.interpolateColor(color1, color2, factor);
  }

  initializeMCPServerStatus() {
    return window.McpStatusPanel.initializeMCPServerStatus(this);
  }

  updateMCPServerStatus() {
    return window.McpStatusPanel.updateMCPServerStatus(this);
  }

  setMCPServerUIStatus(status, info) {
    return window.McpStatusPanel.setMCPServerUIStatus(status, info);
  }

  toggleMCPBridge() {
    return window.McpStatusPanel.toggleMCPBridge(this);
  }

  updateMCPBridgeUI(connected) {
    return window.McpStatusPanel.updateMCPBridgeUI(this, connected);
  }

  toggleLocalMCPServer() {
    return window.McpStatusPanel.toggleLocalMCPServer(this);
  }

  // Global top-right notification method (single unified toast renderer)
  showNotification(message, type = 'info', duration) {
    if (typeof document === 'undefined' || !document.body) return;

    const rawType = String(type || 'info').toLowerCase();
    const normalizedType =
      rawType === 'warn'
        ? 'warning'
        : ['success', 'error', 'warning', 'info'].includes(rawType)
          ? rawType
          : 'info';

    // Strip leading status emojis/symbols so messages never render a second icon
    // alongside the notification's FontAwesome status icon (e.g. duplicate checkmarks).
    const cleanMessage = String(message ?? '').replace(/^(?:✅|✓|✔|❌|⚠️|⚠|ℹ️|ℹ|🧪|📭|🔍)+\s*/u, '');

    const now = Date.now();
    if (!this._recentNotifications) this._recentNotifications = new Map();
    const dedupKey = `${normalizedType}:${cleanMessage}`;
    const lastShown = this._recentNotifications.get(dedupKey);
    if (lastShown && now - lastShown < 800) return;
    this._recentNotifications.set(dedupKey, now);

    let container = document.getElementById('globalNotificationContainer');
    if (!container) {
      container = document.createElement('div');
      container.id = 'globalNotificationContainer';
      container.className = 'notification-container global-notification-container';
      document.body.appendChild(container);
    }

    // Cap visible toasts to avoid flooding the viewport
    while (container.children.length >= 5) {
      container.firstElementChild?.remove();
    }

    const iconName =
      normalizedType === 'success'
        ? 'check-circle'
        : normalizedType === 'error'
          ? 'exclamation-circle'
          : normalizedType === 'warning'
            ? 'exclamation-triangle'
            : 'info-circle';

    // Create notification element
    const notification = document.createElement('div');
    notification.className = `notification notification-${normalizedType}`;
    notification.setAttribute('role', normalizedType === 'error' ? 'alert' : 'status');
    notification.innerHTML = `
            <div class="notification-content">
                <i class="fas fa-${iconName}" aria-hidden="true"></i>
                <span></span>
            </div>
        `;
    notification.querySelector('span').textContent = cleanMessage;

    container.appendChild(notification);

    // Animate in
    setTimeout(() => notification.classList.add('show'), 20);

    const resolvedDuration =
      typeof duration === 'number' && Number.isFinite(duration) && duration > 0
        ? duration
        : typeof duration === 'object' && duration !== null && Number.isFinite(duration.duration) && duration.duration > 0
          ? duration.duration
          : normalizedType === 'error'
            ? 4500
            : 3000;

    setTimeout(() => {
      notification.classList.remove('show');
      setTimeout(() => {
        if (notification.parentElement) {
          notification.parentElement.removeChild(notification);
        }
      }, 300);
    }, resolvedDuration);
  }

  /**
   * Open Resource Manager window
   */
  openResourceManager() {
    try {
      // Use IPC to request opening the Resource Manager from main process
      ipcRenderer.send('open-resource-manager');

      this.updateStatus('Opening Resource Manager window...', {
        highlight: true,
        color: '#3b82f6',
        duration: 2500,
        restore: true,
      });
    } catch (error) {
      console.error('Failed to open Resource Manager:', error);
      this.showNotification('Unable to open Resource Manager window', 'error');
    }
  }

  /**
   * Open Project Manager window
   */
  async openProjectManagerWindow() {
    const request = async (action, filePath) => {
      if (!window.electronAPI?.projectManagerAction) throw new Error('Project Manager API unavailable');
      const result = await window.electronAPI.projectManagerAction({ action, filePath });
      if (!result?.success) throw new Error(result?.error || 'Project Manager request failed');
      return result;
    };
    await request('open');
    return {
      projectManagerWindow: {
        saveCurrentProject: () => request('saveCurrentProject'),
        saveProjectAs: () => request('saveProjectAs'),
        saveCurrentProjectAsXML: () => request('exportProjectAsXML'),
        loadProjectFromFile: filePath => request('loadProjectFromFile', filePath),
        clearRecentProjects: () => request('clearRecentProjects'),
      },
    };
  }

  /**
   * Initialize Plugin Management UI with retry mechanism
   */
  async initializePluginManagementUI() {
    if (this.pluginManagementUI) return this.pluginManagementUI;
    if (this.pluginManagementInitializationPromise) return this.pluginManagementInitializationPromise;

    this.pluginManagementInitializationPromise = (async () => {
      try {
        if (this.chatManager?.pluginInitializationError) await this.chatManager.initializePluginManager();
        if (this.chatManager?.waitForPluginManager) {
          await this.chatManager.waitForPluginManager();
        }
        if (!this.chatManager?.pluginManager) {
          throw new Error(this.chatManager?.pluginInitializationError || 'Plugin manager is not available');
        }

        await this.loadPluginDevelopmentModules();
        this.pluginManagementUI = new PluginManagementUI(this.chatManager.pluginManager, this.configManager);
        window.pluginManagementUI = this.pluginManagementUI;
        return this.pluginManagementUI;
      } catch (error) {
        console.error('❌ Error initializing PluginManagementUI:', error);
        this.showNotification('Plugin Management could not be initialized. ' + error.message, 'error');
        return null;
      } finally {
        this.pluginManagementInitializationPromise = null;
      }
    })();

    return this.pluginManagementInitializationPromise;
  }

  async loadPluginDevelopmentModules() {
    const modules = [
      'modules/PluginTestHelpers.js',
      'modules/CircosPluginTestSuite.js',
      'modules/PluginTestFramework.js',
      'modules/PluginTestManager.js',
      'modules/PluginDemoGenerator.js',
      'modules/PluginRealTestDemonstrator.js',
      'modules/PluginTestWindowMenuManager.js',
    ];

    for (const modulePath of modules) {
      if (document.querySelector(`script[src="${modulePath}"]`)) continue;
      await new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = modulePath;
        script.onload = resolve;
        script.onerror = () => reject(new Error(`Failed to load ${modulePath}`));
        document.head.appendChild(script);
      });
    }
  }

  /**
   * Handle Copy action from Edit menu
   */
  async handleMenuCopy() {
    try {
      const activeElement = document.activeElement;
      let text;
      if (activeElement.matches('input, textarea')) {
        const { selectionStart, selectionEnd, value } = activeElement;
        if (selectionStart !== null && selectionEnd !== null) {
          text = value.slice(selectionStart, selectionEnd);
        }
      } else {
        const selection = window.getSelection();
        const textRegion = activeElement.closest('[data-selectable-text]');
        const scope = activeElement.isContentEditable ? activeElement : textRegion;
        if (!scope || (scope.contains(selection?.anchorNode) && scope.contains(selection?.focusNode))) {
          text = selection?.toString();
        }
      }

      if (text) {
        await navigator.clipboard.writeText(text);
        this.showNotification('Text copied to clipboard', 'success');
        return;
      }

      if (activeElement.isContentEditable || activeElement.closest('input, textarea, [data-selectable-text]')) {
        return;
      }

      const isGenomeView = activeElement.closest('#viewerContainer');
      const hasSequenceSelection = this.currentSequenceSelection?.active || this.sequenceSelection?.active;
      if (
        (isGenomeView || (activeElement === document.body && hasSequenceSelection)) &&
        this.sequenceUtils &&
        this.currentSequence?.[this.currentChromosome]
      ) {
        if (this.sequenceEditing) {
          await this.sequenceEditing.dispatch('copy');
          return;
        }
        await this.sequenceUtils.copySequence();
      }
    } catch (error) {
      console.error('Error in handleMenuCopy:', error);
      this.showNotification('Error copying content', 'error');
    }
  }

  /**
   * Handle Paste action from Edit menu
   */
  handleMenuPaste() {
    try {
      // Allow Edit menu to work regardless of focus state
      // This ensures menu copy/paste work when accessed via menu bar

      const activeElement = document.activeElement;

      if (
        (this.directEditSession?.isEditModeActive?.() || this.directEditSession?.queueMode) &&
        !activeElement?.closest?.('input, textarea, [contenteditable=true]') &&
        activeElement?.closest?.('#sequenceContent, #plasmidMap')
      ) {
        void this.sequenceEditing.dispatch('paste');
        return;
      }

      // If focused on an input field or textarea
      if (activeElement && (activeElement.tagName === 'INPUT' || activeElement.tagName === 'TEXTAREA')) {
        navigator.clipboard
          .readText()
          .then(text => {
            if (!text.trim()) {
              this.showNotification('Clipboard is empty', 'warning');
              return;
            }

            // Insert text at cursor position
            const start = activeElement.selectionStart;
            const end = activeElement.selectionEnd;
            const currentValue = activeElement.value;
            const supportsTextSelection = typeof start === 'number' && typeof end === 'number';

            if (supportsTextSelection) {
              const newValue = currentValue.substring(0, start) + text + currentValue.substring(end);
              activeElement.value = newValue;

              // Set cursor position after pasted text
              const newCursorPosition = start + text.length;
              activeElement.setSelectionRange(newCursorPosition, newCursorPosition);
            } else {
              activeElement.value = text.trim();
            }

            // Trigger input event for any listeners
            activeElement.dispatchEvent(new Event('input', { bubbles: true }));

            this.showNotification(`Pasted ${text.length} characters`, 'success');
          })
          .catch(err => {
            console.error('Failed to paste text:', err);
            this.showNotification('Failed to paste from clipboard', 'error');
          });
        return;
      }

      // No suitable target for pasting
      this.showNotification('No input field selected for pasting', 'warning');
    } catch (error) {
      console.error('Error in handleMenuPaste:', error);
      this.showNotification('Error pasting content', 'error');
    }
  }

  /**
   * Handle Select All action from Edit menu
   */
  handleMenuSelectAll() {
    const activeElement = document.activeElement;
    if (activeElement.matches('button, select, [role="button"], [role="menuitem"], [role="tab"]')) return;

    if (activeElement.matches('input, textarea')) {
      activeElement.select();
      return;
    }

    if (activeElement.isContentEditable) {
      // Chromium scopes the native editing command to the focused editing host.
      document.execCommand('selectAll');
      return;
    }

    const textRegion = activeElement.closest('[data-selectable-text]');
    if (textRegion) {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(textRegion);
      selection.removeAllRanges();
      selection.addRange(range);
    }
  }
}

// Initialize the CodeXomics when the page loads
document.addEventListener('DOMContentLoaded', () => {
  // Deferred dependencies run before DOMContentLoaded. Construct once so a
  // failure cannot install a second set of global event handlers.
  Promise.resolve()
    .then(() => {
      console.log('✅ All required scripts loaded, initializing CodeXomics...');
      window.genomeBrowser = new GenomeBrowser();
      window.app = window.genomeBrowser; // Ensure app is available for benchmark system
      if (window.genomeBrowser.isSettingsDocument) return;
      markGenomeStartup('view-ready');
      requestAnimationFrame(() => markGenomeStartup('first-frame'));

      // Initialize enhanced citation display after a delay to ensure modules are loaded
      const initializeEnhancedCitationDisplay = () => {
        console.log('Initializing Enhanced Citation Display...');
        console.log('EnhancedCitationDisplay available:', typeof window.EnhancedCitationDisplay);
        console.log('LiteratureAPIService available:', typeof window.LiteratureAPIService);

        if (window.EnhancedCitationDisplay && window.LiteratureAPIService) {
          try {
            window.genomeBrowser.enhancedCitationDisplay = new EnhancedCitationDisplay(window.genomeBrowser);
            window.genomeBrowser.enhancedCitationDisplay.init();
            window.enhancedCitationDisplay = window.genomeBrowser.enhancedCitationDisplay;
            console.log('✅ Enhanced Citation Display initialized successfully');
            return true;
          } catch (error) {
            console.error('❌ Error initializing Enhanced Citation Display:', error);
            return false;
          }
        } else {
          console.warn('⚠️ Enhanced Citation Display modules not available');
          return false;
        }
      };

      // Try to initialize Enhanced Citation Display immediately
      // If it fails, try again after a short delay to ensure scripts are loaded
      if (!initializeEnhancedCitationDisplay()) {
        console.log('⏳ Retrying Enhanced Citation Display initialization after delay...');
        setTimeout(() => {
          if (!initializeEnhancedCitationDisplay()) {
            console.warn('⚠️ Enhanced Citation Display initialization failed after retry, but continuing...');
          }
        }, 500);
      }
    })
    .catch(error => {
      console.error('Failed to initialize CodeXomics:', error);
    });
});

// Load MicrobeGenomicsFunctions for chat integration
document.addEventListener('DOMContentLoaded', function () {
  // Dynamically load MicrobeGenomicsFunctions if not already loaded
  if (!window.MicrobeFns) {
    const script = document.createElement('script');
    script.src = './modules/MicrobeGenomicsFunctions.js';
    script.onload = function () {
      console.log('MicrobeGenomicsFunctions loaded successfully');
      // Trigger re-initialization of ChatManager if it exists
      if (window.chatManager && window.chatManager.initializeMicrobeGenomicsFunctions) {
        window.chatManager.initializeMicrobeGenomicsFunctions();
      }
    };
    script.onerror = function () {
      console.error('Failed to load MicrobeGenomicsFunctions');
    };
    document.head.appendChild(script);
  } else {
    console.log('MicrobeGenomicsFunctions already available');
  }
});

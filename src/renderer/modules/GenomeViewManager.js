/**
 * GenomeViewManager - Independent positions and display state within one genome tab
 * Provides view creation, switching, closing, and state isolation
 */
class GenomeViewManager {
  static DEFAULT_FEATURE_FILTERS = {
    showGenes: 'genes',
    showCDS: 'CDS',
    showMRNA: 'mRNA',
    showTRNA: 'tRNA',
    showRRNA: 'rRNA',
    showPromoter: 'promoter',
    showTerminator: 'terminator',
    showRegulatory: 'regulatory',
    showSource: 'source',
    showMiscFeature: 'misc_feature',
    showRepeatRegion: 'repeat_region',
    showBedFeature: 'bed_feature',
    showOther: 'other',
  };

  static STANDING_SIDEBAR_SECTIONS = [
    'tracksSection',
    'featuresSection',
    'plasmidDisplaySection',
    'plasmidAnalysisSection',
    'operonsSection',
  ];

  constructor(genomeBrowser) {
    this.genomeBrowser = genomeBrowser;
    this.views = new Map(); // Store view instances
    this.activeViewId = null;
    this.nextViewId = 1;

    // Initialize UI elements
    this.viewContainer = document.getElementById('viewContainer');
    this.newViewButton = document.getElementById('newViewButton');
    this.viewSettingsButton = document.getElementById('viewSettingsButton');
    this.toggleBannerButton = document.getElementById('toggleBannerButton');
    this.headerElement = document.querySelector('header.header');
    this.bannerCollapsed = localStorage.getItem('bannerCollapsed') === 'true';

    // Check if required elements exist
    if (!this.viewContainer) {
      console.error('GenomeViewManager: Required DOM element "viewContainer" not found');
    }
    if (!this.newViewButton) {
      console.error('GenomeViewManager: Required DOM element "newViewButton" not found');
    }
    if (!this.viewSettingsButton) {
      console.error('GenomeViewManager: Required DOM element "viewSettingsButton" not found');
    }
    if (!this.toggleBannerButton) {
      console.warn(
        'GenomeViewManager: Optional DOM element "toggleBannerButton" not found. Banner toggle functionality disabled.'
      );
    }
    if (!this.headerElement) {
      console.warn(
        'GenomeViewManager: Optional DOM element "header.header" not found. Banner toggle functionality disabled.'
      );
    }

    // View state isolation
    this.viewStates = new Map(); // Store individual view states

    // View rendering cache system
    this.viewCache = new Map(); // Store cached DOM content for each view
    this.cacheSettings = {
      enabled: false, // Default to disabled
      maxCacheSize: 10, // Maximum number of cached views
      cacheTimeout: 30 * 60 * 1000, // 30 minutes cache timeout
    };

    // Position indicator settings
    this.positionIndicatorSettings = {
      height: 4, // Height in pixels
      defaultColor: '#1a73e8', // Default indicator color
      opacity: 0.8, // Indicator opacity
      borderWidth: 2, // Border width in pixels
      trackBackgroundColor: '#e0e0e0', // Track background color
      trackBorderColor: '#cccccc', // Track border color
      trackBorderRadius: 2, // Track border radius in pixels
      enableChromosomeColors: true, // Use chromosome-specific colors
      enableAnimations: true, // Enable hover animations
    };

    // Configuration manager integration for persistent storage
    this.configManager = this.genomeBrowser.configManager;
    this.isPersistenceEnabled = false;

    // Modal managers for draggable and resizable functionality
    this.modalDragManager = null;
    this.resizableModalManager = null;

    this.initializeEventListeners();
    this.initializeViewSettings();
    this.initializeModalManagers();
    if (this.genomeBrowser.isSettingsDocument) {
      this.configManager.waitForInit().then(async () => this.applyStoredViewSettings(await this.configManager.getViewSettings()));
      return;
    }
    this.initializePersistence();

    // Initialize drag-and-drop functionality for track reordering
    this.initializeTrackDragAndDrop();

    // Mapping between DOM class suffixes and internal track type keys
    this._trackTypeMap = {
      gene: 'genes',
      gc: 'gc',
      variant: 'variants',
      reads: 'reads',
      protein: 'proteins',
      wig: 'wigTracks',
      'sequence-line': 'sequenceLine',
      sequence: 'sequence',
      actions: 'actions',
      blast: 'blast',
    };

    // Force visibility of position indicators after a short delay
    setTimeout(() => {
      this.forcePositionIndicatorVisibility();
      // Apply initial position indicator settings
      this.applyPositionIndicatorSettings();
    }, 1000);
  }

  /**
   * Deep copy trackSettings to ensure proper view state isolation.
   * trackSettings has nested objects per track type (genes, reads, etc.)
   * that would share references with shallow spread copy.
   */
  deepCopyTrackSettings(settings) {
    if (!settings || typeof settings !== 'object') return {};
    try {
      // Use structured clone for deep copy (faster than JSON.parse/stringify)
      return structuredClone(settings);
    } catch (e) {
      // Fallback for older environments
      return JSON.parse(JSON.stringify(settings));
    }
  }

  /**
   * Normalize a view state's visibleTracks (Set in memory, Array or plain object after JSON persistence)
   */
  normalizeVisibleTracks(visibleTracks) {
    if (!visibleTracks) return null;
    if (visibleTracks instanceof Set) return new Set(visibleTracks);
    if (Array.isArray(visibleTracks)) return new Set(visibleTracks);
    if (typeof visibleTracks === 'object') {
      return new Set(
        Object.entries(visibleTracks)
          .filter(([, visible]) => visible !== false)
          .map(([trackType]) => (trackType === 'wig' ? 'wigTracks' : trackType))
      );
    }
    return null;
  }

  restoreVisibleTracks(viewState) {
    const visibleTracks = this.normalizeVisibleTracks(viewState.visibleTracks);
    if (visibleTracks) {
      this.genomeBrowser.visibleTracks = visibleTracks;
    } else if (viewState.trackVisibility) {
      // Backward compatibility: build visibleTracks from trackVisibility object
      this.genomeBrowser.visibleTracks = new Set();
      Object.entries(viewState.trackVisibility).forEach(([trackType, isVisible]) => {
        if (isVisible) {
          const trackName = trackType === 'wig' ? 'wigTracks' : trackType;
          this.genomeBrowser.visibleTracks.add(trackName);
        }
      });
    }
  }

  syncFeatureFilterCheckboxes() {
    const filters = this.genomeBrowser.geneFilters || this.genomeBrowser.featureVisibility;
    if (!filters || typeof document === 'undefined') return;
    const filterMap =
      (typeof window !== 'undefined' && window.WorkspaceActions?.filters) || GenomeViewManager.DEFAULT_FEATURE_FILTERS;
    for (const [toolbarId, key] of Object.entries(filterMap)) {
      if (!Object.prototype.hasOwnProperty.call(filters, key)) continue;
      const toolbarCheckbox = document.getElementById(toolbarId);
      if (toolbarCheckbox) toolbarCheckbox.checked = Boolean(filters[key]);
      const sidebarCheckbox = document.getElementById(toolbarId.replace(/^show/, 'sidebarShow'));
      if (sidebarCheckbox) sidebarCheckbox.checked = Boolean(filters[key]);
    }
  }

  isSidebarCurrentlyVisible() {
    const sidebar = typeof document !== 'undefined' ? document.getElementById('sidebar') : null;
    if (!sidebar) return false;
    return !sidebar.classList.contains('collapsed') && !sidebar.classList.contains('hidden');
  }

  restoreSidebarVisibility(viewState) {
    if (typeof viewState?.sidebarVisible !== 'boolean' || typeof document === 'undefined') return;
    const sidebar = document.getElementById('sidebar');
    if (!sidebar) return;
    const handled =
      typeof this.genomeBrowser?.uiManager?.setSidebarCollapsed === 'function' &&
      this.genomeBrowser.uiManager.setSidebarCollapsed(!viewState.sidebarVisible, { persist: false });
    if (!handled) {
      sidebar.classList.toggle('hidden', !viewState.sidebarVisible);
      sidebar.classList.toggle('collapsed', !viewState.sidebarVisible);
    }
  }

  isSequencePanelCollapsed() {
    if (typeof document === 'undefined') return false;
    const section = document.getElementById('sequenceDisplaySection');
    const display = document.getElementById('sequenceDisplay');
    return Boolean(section?.classList.contains('collapsed') || display?.classList.contains('collapsed'));
  }

  restoreSequencePanelCollapse(viewState) {
    if (typeof viewState?.sequenceCollapsed !== 'boolean' || typeof document === 'undefined') return;
    const section = document.getElementById('sequenceDisplaySection');
    const display = document.getElementById('sequenceDisplay');
    if (!section || !display) return;
    const canCollapse = this.genomeBrowser?.uiManager?.canCollapseSequenceTrack?.() !== false;
    const shouldCollapse = viewState.sequenceCollapsed && canCollapse;
    if (typeof this.genomeBrowser?.sequenceUtils?.toggleSequenceTrackCollapse === 'function') {
      this.genomeBrowser.sequenceUtils.toggleSequenceTrackCollapse(shouldCollapse);
    } else {
      display.classList.toggle('collapsed', shouldCollapse);
      section.classList.toggle('collapsed', shouldCollapse);
    }
  }

  captureTrackSettingsSnapshot() {
    const trackRenderer = this.genomeBrowser?.trackRenderer;
    if (!trackRenderer) return {};
    const base = this.deepCopyTrackSettings(trackRenderer.trackSettings);
    // Materialize core track settings so a view never falls through to global config
    // after another inner tab edits and persists its own track settings.
    if (typeof trackRenderer.getTrackSettings === 'function') {
      for (const trackType of ['genes', 'sequence']) {
        if (!base[trackType]) {
          const resolved = trackRenderer.getTrackSettings(trackType);
          if (resolved) base[trackType] = this.deepCopyTrackSettings(resolved);
        }
      }
    }
    return base;
  }

  getCollapsedSidebarSectionIds() {
    if (typeof document === 'undefined') return [];
    return Array.from(document.querySelectorAll('.sidebar-section.section-collapsed'))
      .map(section => section.id)
      .filter(Boolean);
  }

  restoreCollapsedSidebarSections(viewState) {
    if (!Array.isArray(viewState?.collapsedSidebarSections) || typeof document === 'undefined') return;
    const collapsedSet = new Set(viewState.collapsedSidebarSections);
    document.querySelectorAll('.sidebar-section[id]').forEach(section => {
      const collapsed = collapsedSet.has(section.id);
      section.classList.toggle('section-collapsed', collapsed);
      section.querySelector(':scope > .section-header')?.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    });
  }

  syncSequenceDisplayForRestoredView() {
    const seqUtils = this.genomeBrowser?.sequenceUtils;
    if (!seqUtils) return;
    seqUtils.clearRenderCache?.();
    seqUtils.updateSequenceLineHeightCSS?.();
    seqUtils.syncSequenceHeaderToggleButtons?.();
  }

  /**
   * Initialize event listeners for view management
   */
  initializeEventListeners() {
    // New view button
    this.newViewButton.addEventListener('click', () => {
      this.createNewView();
    });

    // Banner toggle button
    if (this.toggleBannerButton && this.headerElement) {
      // Apply saved state on load
      if (this.bannerCollapsed) {
        this.setBannerCollapsed(true);
      }
      this.toggleBannerButton.addEventListener('click', () => {
        this.setBannerCollapsed(!this.bannerCollapsed);
      });
    }

    // Handle keyboard shortcuts
    document.addEventListener('keydown', e => {
      if (e.ctrlKey || e.metaKey) {
        switch (e.key) {
          case 't':
            e.preventDefault();
            this.createNewView();
            break;
          case 'w':
            if (this.views.size > 1) {
              e.preventDefault();
              this.closeView(this.activeViewId);
            }
            break;
          case 'Tab':
            e.preventDefault();
            this.switchToNextView(e.shiftKey);
            break;
        }
      }

      // Number keys for direct view switching
      if ((e.ctrlKey || e.metaKey) && e.key >= '1' && e.key <= '9') {
        e.preventDefault();
        const viewIndex = parseInt(e.key) - 1;
        const viewIds = Array.from(this.views.keys());
        if (viewIds[viewIndex]) {
          this.switchToView(viewIds[viewIndex]);
        }
      }
    });
  }

  setBannerCollapsed(collapsed) {
    if (!this.headerElement || !this.toggleBannerButton) {
      return false;
    }

    this.bannerCollapsed = !!collapsed;
    this.headerElement.classList.toggle('collapsed', this.bannerCollapsed);
    this.toggleBannerButton.classList.toggle('banner-collapsed', this.bannerCollapsed);
    localStorage.setItem('bannerCollapsed', String(this.bannerCollapsed));
    window.dispatchEvent(new Event('resize'));
    return true;
  }

  /**
   * Initialize persistence system with ConfigManager
   */
  async initializePersistence() {
    if (!this.configManager) {
      console.warn('ConfigManager not available, view persistence disabled');
      this.createInitialView();
      return;
    }

    try {
      // Wait for ConfigManager to be ready
      await this.configManager.waitForInitialization();

      // Check if persistence is enabled
      const viewSettings = await this.configManager.getViewSettings();
      this.isPersistenceEnabled = viewSettings.persistViewStates !== false;

      // Restore the values edited in the View Behavior Settings modal
      this.applyStoredViewSettings(viewSettings);

      if (this.isPersistenceEnabled) {
        console.log('View persistence enabled');

        // Try to restore views from last session
        if (viewSettings.restoreViewsOnStartup) {
          await this.restoreSessionViews();
        } else {
          this.createInitialView();
        }
      } else {
        console.log('View persistence disabled');
        this.createInitialView();
      }
    } catch (error) {
      console.error('Failed to initialize view persistence:', error);
      this.createInitialView();
    }
  }

  /**
   * Apply cache and position indicator settings persisted by a previous session
   */
  applyStoredViewSettings(viewSettings) {
    if (!viewSettings) return;

    if (viewSettings.cacheSettings) {
      this.cacheSettings = { ...this.cacheSettings, ...viewSettings.cacheSettings };
    }

    if (viewSettings.positionIndicatorSettings) {
      this.positionIndicatorSettings = {
        ...this.positionIndicatorSettings,
        ...viewSettings.positionIndicatorSettings,
      };
    }
  }

  /**
   * Restore views from last session
   */
  async restoreSessionViews() {
    try {
      const lastSessionViews = await this.configManager.getLastSessionViews();
      const viewStates = await this.configManager.getViewStates();

      if (lastSessionViews.length > 0) {
        let restoredCount = 0;

        for (const viewId of lastSessionViews) {
          const savedState = viewStates[viewId];
          if (savedState) {
            await this.restoreViewFromState(viewId, savedState);
            restoredCount++;
          }
        }

        if (restoredCount > 0) {
          // Restore active view
          const activeViewId = await this.configManager.getActiveView();
          if (activeViewId && this.views.has(activeViewId)) {
            this.switchToView(activeViewId);
          } else {
            // Switch to first view if active view not found
            const firstView = Array.from(this.views.keys())[0];
            if (firstView) {
              this.switchToView(firstView);
            }
          }

          console.log(`Restored ${restoredCount} views from last session`);
          return;
        }
      }

      // If no views were restored, create initial view
      this.createInitialView();
    } catch (error) {
      console.error('Error restoring session views:', error);
      this.createInitialView();
    }
  }

  /**
   * Restore a specific view from saved state
   */
  async restoreViewFromState(viewId, savedState) {
    try {
      // Create view element without navigating to it
      const viewElement = this.createViewElement(viewId, savedState.title || 'Restored View');
      this.viewContainer.appendChild(viewElement);
      this.views.set(viewId, viewElement);
      this.refreshViewIndexBadges();

      // Store the saved state
      this.viewStates.set(viewId, savedState);

      // Update nextViewId to avoid conflicts
      const viewNumber = parseInt(viewId.replace('view-', ''));
      if (viewNumber >= this.nextViewId) {
        this.nextViewId = viewNumber + 1;
      }

      console.log(`View ${viewId} restored: ${savedState.title}`);
    } catch (error) {
      console.error(`Error restoring view ${viewId}:`, error);
    }
  }

  /**
   * Create initial view on startup
   */
  createInitialView() {
    // Check if view container exists before creating view
    if (!this.viewContainer) {
      console.error('GenomeViewManager: viewContainer element not found. View functionality will be disabled.');
      return;
    }
    this.createNewView('Welcome');
  }

  /**
   * Create a new view for the same genome at current or specified position
   */
  createNewView(title = null, specificPosition = null) {
    // Check if view container exists
    if (!this.viewContainer) {
      console.error('GenomeViewManager: Cannot create view - viewContainer element not found');
      return null;
    }

    const viewId = `view-${this.nextViewId++}`;

    // Auto-generate title based on current position if not provided
    if (!title) {
      if (this.genomeBrowser.currentChromosome && this.genomeBrowser.currentPosition) {
        const chr = this.genomeBrowser.currentChromosome;
        const start = this.genomeBrowser.currentPosition.start;
        const end = this.genomeBrowser.currentPosition.end;
        title = `${chr}:${start.toLocaleString()}-${end.toLocaleString()}`;
      } else {
        title = 'New Position';
      }
    }

    // Create view element
    const viewElement = this.createViewElement(viewId, title);
    this.viewContainer.appendChild(viewElement);

    // Create view state inheriting current genome data
    const viewState = this.createViewState(viewId, title, specificPosition);
    this.views.set(viewId, viewElement);
    this.viewStates.set(viewId, viewState);
    this.refreshViewIndexBadges();

    // Apply position visualization immediately if we have position data
    if (specificPosition) {
      this.updateViewPositionVisualization(
        viewId,
        specificPosition.chromosome,
        specificPosition.start,
        specificPosition.end
      );
    } else if (this.genomeBrowser.currentChromosome && this.genomeBrowser.currentPosition) {
      // Use current browser position if no specific position provided
      this.updateViewPositionVisualization(
        viewId,
        this.genomeBrowser.currentChromosome,
        this.genomeBrowser.currentPosition.start + 1,
        this.genomeBrowser.currentPosition.end
      );
    }

    // Inherit plasmid feature type visibility (stored per view state) for the new view
    this.genomeBrowser.plasmidView?.inheritFeatureFilters?.(this.getCurrentViewState(), viewState);

    // Switch to new view
    this.switchToView(viewId, true);

    console.log(`Created new view: ${viewId} - ${title} (same genome, different position)`);
    return viewId;
  }

  /**
   * Create view DOM element
   */
  createViewElement(viewId, title) {
    const view = document.createElement('div');
    view.className = 'genome-view';
    view.dataset.viewId = viewId;
    const viewIndex = this.views.has(viewId) ? Array.from(this.views.keys()).indexOf(viewId) : this.views.size;

    view.innerHTML = `
            <span class="view-index-badge" title="LLM view_index ${viewIndex}" aria-label="LLM view_index ${viewIndex}">${viewIndex}</span>
            <span class="view-title"></span>
            <div class="view-position-visualization">
                <div class="chromosome-track" title="Chromosome position indicator">
                    <div class="position-indicator"></div>
                </div>
            </div>
            <button class="view-close-button" title="Close view">
                <i class="fas fa-times"></i>
            </button>
        `;
    view.querySelector('.view-title').textContent = title;

    // Add event listeners
    view.addEventListener('click', e => {
      if (!e.target.closest('.view-close-button')) {
        this.switchToView(viewId);
      }
    });

    const closeButton = view.querySelector('.view-close-button');
    closeButton.addEventListener('click', e => {
      e.stopPropagation();
      this.closeView(viewId);
    });

    // Initialize position indicator with default visibility
    this.initializeViewPositionVisualization(view);

    // Apply animation setting
    if (this.positionIndicatorSettings.enableAnimations) {
      view.classList.add('animations-enabled');
    }

    return view;
  }

  /**
   * Refresh visible 0-based view indexes used by LLM view_index parameters.
   */
  refreshViewIndexBadges() {
    Array.from(this.views.entries()).forEach(([viewId, viewElement], index) => {
      const badge = viewElement.querySelector('.view-index-badge');
      if (!badge) return;
      badge.textContent = String(index);
      badge.title = `LLM view_index ${index}`;
      badge.setAttribute('aria-label', `LLM view_index ${index}`);
      viewElement.dataset.viewIndex = String(index);
    });
  }

  /**
   * Create view state inheriting current genome data for position-based browsing
   */
  createViewState(viewId, title, specificPosition = null) {
    // Inherit current genome data from the browser
    const currentGenome = this.genomeBrowser.currentSequence || null;
    const currentAnnotations = this.genomeBrowser.currentAnnotations || null;
    const currentVariants = this.genomeBrowser.currentVariants || null;
    const currentChromosome = specificPosition?.chromosome || this.genomeBrowser.currentChromosome || null;

    // Use specific position if provided, otherwise use current position
    let position;
    if (specificPosition) {
      position = { ...specificPosition };
    } else if (this.genomeBrowser.currentPosition) {
      position = { ...this.genomeBrowser.currentPosition };
    } else {
      position = { start: 0, end: 1000 };
    }

    // Copy current UI state
    const currentSidebarVisible = this.isSidebarCurrentlyVisible();
    const currentTrackTypes = new Set(
      this.genomeBrowser.trackVisibility
        ? Object.entries(this.genomeBrowser.trackVisibility)
            .filter(([_, visible]) => visible)
            .map(([type, _]) => type)
        : ['genes', 'sequence']
    );

    // Copy current track visibility and feature visibility
    const currentTrackVisibility = this.genomeBrowser.trackVisibility
      ? { ...this.genomeBrowser.trackVisibility }
      : { genes: true, gc: true, variants: false, reads: false, proteins: false, sequence: true, actions: false };
    const currentVisibleTracks = this.genomeBrowser.visibleTracks
      ? new Set(this.genomeBrowser.visibleTracks)
      : new Set(['genes', 'sequence']);
    const currentViewState = this.getCurrentViewState();
    const currentTrackOrder =
      currentViewState?.trackOrder?.length > 0 ? [...currentViewState.trackOrder] : this.getTrackOrder();
    const currentTrackSizes = { ...(currentViewState?.trackSizes || {}) };
    const currentFeatureVisibility = this.genomeBrowser.geneFilters
      ? { ...this.genomeBrowser.geneFilters }
      : this.genomeBrowser.featureVisibility
        ? { ...this.genomeBrowser.featureVisibility }
        : {
            genes: false,
            CDS: true,
            mRNA: true,
            tRNA: true,
            rRNA: true,
            promoter: true,
            terminator: true,
            regulatory: true,
            other: true,
          };

    return {
      id: viewId,
      title: title,
      isActive: false,
      isLoading: false,

      // Inherit genome data state from current browser (shared across all views)
      genomeData: currentGenome,
      currentChromosome: currentChromosome,
      currentSequence: currentGenome,
      currentAnnotations: currentAnnotations,
      currentVariants: currentVariants,
      currentPosition: position,

      // Reference shared managers (these are shared across all views)
      readsManager: this.genomeBrowser.readsManager,
      currentWIGTracks: this.genomeBrowser.currentWIGTracks || {},
      wigTrackOrder: this.genomeBrowser.wigTrackOrder || [],

      // File management state (shared references to loaded files)
      loadedFiles: this.genomeBrowser.loadedFiles || [],
      annotationTracks: this.genomeBrowser.annotationTracks || [],

      // UI state (inherit current state but keep independent)
      sidebarVisible: currentSidebarVisible,
      sidebarActiveView:
        this.genomeBrowser?.uiManager?.getActiveSidebarView?.() || currentViewState?.sidebarActiveView || null,
      collapsedSidebarSections: this.getCollapsedSidebarSectionIds(),
      activeTrackTypes: currentTrackTypes,

      // Display mode: plasmid map vs linear genome view and sequence panel layout
      plasmidViewOpen: this.genomeBrowser.plasmidView
        ? Boolean(this.genomeBrowser.plasmidView.active)
        : Boolean(currentViewState?.plasmidViewOpen),
      plasmidState: this.genomeBrowser.plasmidView?.captureViewState
        ? this.genomeBrowser.plasmidView.captureViewState(currentViewState)
        : currentViewState?.plasmidState
          ? this.deepCopyTrackSettings(currentViewState.plasmidState)
          : null,
      sequencePanelDock:
        this.genomeBrowser?.uiManager?.getSequencePanelDock?.() || currentViewState?.sequencePanelDock || 'bottom',
      sequenceCollapsed: this.isSequencePanelCollapsed(),
      sequencePanelWidth:
        currentViewState?.sequencePanelWidth ?? this.genomeBrowser?.uiManager?.getSequencePanelWidth?.() ?? null,

      // Track management state (independent per view)
      trackVisibility: currentTrackVisibility,
      visibleTracks: currentVisibleTracks,
      featureVisibility: currentFeatureVisibility,
      trackSettings: this.captureTrackSettingsSnapshot(),
      headerStates: this.genomeBrowser.trackRenderer
        ? new Map(this.genomeBrowser.trackRenderer.headerStates)
        : new Map(),
      trackOrder: currentTrackOrder, // Store track display order
      trackSizes: currentTrackSizes, // Store track heights per view

      // History for navigation (start fresh for each view)
      navigationHistory: [],
      historyIndex: -1,

      // Positional region highlights (independent per view, session-only)
      highlights: [],

      // Chat and AI state (start fresh for each view)
      chatHistory: [],
      selectedGene: null,
      selectedRead: null,
      sequenceSelection: { start: null, end: null, active: false },
      currentSequenceSelection: null,

      // Sidebar state (independent per view)
      sidebarPanels: {
        geneDetailsSection: { visible: false, content: null },
        primerDetailsSection: { visible: false, content: null },
        readDetailsSection: { visible: false, content: null },
        variantDetailsSection: { visible: false, content: null },
        searchResultsSection: { visible: false, content: null },
        // Shown by default in the markup, so a new view keeps whatever the user has now
        ...Object.fromEntries(
          GenomeViewManager.STANDING_SIDEBAR_SECTIONS.map(panelId => [
            panelId,
            { visible: this.isSidebarSectionShown(panelId), content: null },
          ])
        ),
      },

      // Search results data (independent per view)
      searchResults: [],

      // "Operons in View" entries (independent per view). A view opened at the
      // current window starts from what is on screen; any other position is
      // filled in when its gene track renders.
      operonsInView: specificPosition ? [] : this.getActiveViewOperonsInView(),

      // Created timestamp
      createdAt: new Date(),
      lastAccessedAt: new Date(),
    };
  }

  /**
   * Switch to a specific view
   */
  switchToView(viewId, creating = false) {
    if (!this.views.has(viewId) || this.activeViewId === viewId) return;

    // Save current view state if there's an active view
    if (this.activeViewId) {
      this.saveCurrentViewState();

      // Cache current view content if caching is enabled
      if (this.cacheSettings.enabled) {
        this.cacheViewContent(this.activeViewId);
      }

      this.setViewActive(this.activeViewId, false);
    }

    // Switch to new view
    this.activeViewId = viewId;
    this.setViewActive(viewId, true);

    // Try to restore from cache first, then fallback to full restore
    if (this.cacheSettings.enabled && this.restoreFromCache(viewId)) {
      console.log(`Restored view ${viewId} from cache`);
    } else {
      // Restore view state with full rendering
      this.restoreViewState(viewId);
    }

    this.genomeBrowser.plasmidView?.refresh();
    window.actionReference?.refreshSourceContext?.();

    if (!creating || this.views.size > 1) {
      this.genomeBrowser.activityLog?.record('view', 'success', {
        action: creating ? 'created' : 'switched',
        id: viewId,
      });
    }

    // Update last accessed time and position visualization
    const viewState = this.viewStates.get(viewId);
    if (viewState) {
      viewState.lastAccessedAt = new Date();

      // Update position visualization for the current view
      if (viewState.currentChromosome && viewState.currentPosition) {
        this.updateViewPositionVisualization(
          viewId,
          viewState.currentChromosome,
          viewState.currentPosition.start + 1,
          viewState.currentPosition.end
        );
      }
    }

    // Persist active view change if enabled
    if (this.isPersistenceEnabled && this.configManager) {
      this.configManager.setActiveView(viewId);
    }

    console.log(`Switched to view: ${viewId}`);
  }

  /**
   * Set view active state in UI
   */
  setViewActive(viewId, isActive) {
    const viewElement = this.views.get(viewId);
    if (viewElement) {
      if (isActive) {
        viewElement.classList.add('active');
        // Scroll view into view if needed
        this.scrollViewIntoView(viewElement);
      } else {
        viewElement.classList.remove('active');
      }
    }

    // Update view state
    const viewState = this.viewStates.get(viewId);
    if (viewState) {
      viewState.isActive = isActive;
    }
  }

  /**
   * Close a view
   */
  closeView(viewId) {
    if (!this.views.has(viewId)) return;

    // Prevent closing the last view
    if (this.views.size <= 1) {
      console.log('Cannot close last view');
      return;
    }

    // Remove view element
    const viewElement = this.views.get(viewId);
    if (viewElement) {
      viewElement.remove();
    }

    // Clean up state and cache
    this.views.delete(viewId);
    this.viewStates.delete(viewId);
    this.genomeBrowser.activityLog?.record('view', 'success', { action: 'closed', id: viewId });
    this.clearViewCache(viewId);
    this.refreshViewIndexBadges();

    // Remove from persistent storage if enabled
    if (this.isPersistenceEnabled && this.configManager) {
      this.configManager.removeViewState(viewId);
    }

    // If closing active view, switch to another view
    if (this.activeViewId === viewId) {
      const remainingViewIds = Array.from(this.views.keys());
      if (remainingViewIds.length > 0) {
        this.switchToView(remainingViewIds[0]);
      }
    }

    console.log(`Closed view: ${viewId}`);
  }

  /**
   * Switch to next/previous view
   */
  switchToNextView(reverse = false) {
    const viewIds = Array.from(this.views.keys());
    const currentIndex = viewIds.indexOf(this.activeViewId);

    if (currentIndex === -1) return;

    let nextIndex;
    if (reverse) {
      nextIndex = currentIndex > 0 ? currentIndex - 1 : viewIds.length - 1;
    } else {
      nextIndex = currentIndex < viewIds.length - 1 ? currentIndex + 1 : 0;
    }

    this.switchToView(viewIds[nextIndex]);
  }

  /**
   * Save current genome browser state to active view
   */
  saveCurrentViewState() {
    if (!this.activeViewId) return;

    const viewState = this.viewStates.get(this.activeViewId);
    if (!viewState) return;

    try {
      // Save position-specific state (unique per view)
      viewState.currentChromosome = this.genomeBrowser.currentChromosome;
      viewState.currentPosition = { ...this.genomeBrowser.currentPosition };

      // Update shared data references (same across all views)
      viewState.currentSequence = this.genomeBrowser.currentSequence;
      viewState.currentAnnotations = this.genomeBrowser.currentAnnotations;
      viewState.currentVariants = this.genomeBrowser.currentVariants;
      viewState.currentWIGTracks = this.genomeBrowser.currentWIGTracks;
      viewState.wigTrackOrder = this.genomeBrowser.wigTrackOrder || [];
      viewState.loadedFiles = this.genomeBrowser.loadedFiles;
      viewState.annotationTracks = this.genomeBrowser.annotationTracks;

      // Save UI state (independent per view)
      viewState.sidebarVisible = this.isSidebarCurrentlyVisible();
      viewState.sequencePanelDock =
        this.genomeBrowser?.uiManager?.getSequencePanelDock?.() || viewState.sequencePanelDock || 'bottom';
      viewState.sequenceCollapsed = this.isSequencePanelCollapsed();

      // Save track management state (independent per view)
      viewState.plasmidViewOpen = this.genomeBrowser.plasmidView
        ? Boolean(this.genomeBrowser.plasmidView.active)
        : Boolean(viewState.plasmidViewOpen);
      this.genomeBrowser.plasmidView?.saveViewState?.(viewState);
      viewState.trackVisibility = { ...this.genomeBrowser.trackVisibility };
      viewState.visibleTracks = new Set(this.genomeBrowser.visibleTracks); // Save the entire Set including instances
      viewState.featureVisibility = this.genomeBrowser.geneFilters
        ? { ...this.genomeBrowser.geneFilters }
        : { ...this.genomeBrowser.featureVisibility };
      viewState.trackOrder = this.getTrackOrder();

      // Save track renderer states (independent per view)
      if (this.genomeBrowser.trackRenderer) {
        viewState.trackSettings = this.captureTrackSettingsSnapshot();
        viewState.headerStates = new Map(this.genomeBrowser.trackRenderer.headerStates);
      }

      // Save selected items (unique per view)
      viewState.selectedGene = this.genomeBrowser.selectedGene;
      viewState.selectedRead = this.genomeBrowser.selectedRead;
      viewState.sequenceSelection = this.genomeBrowser.sequenceSelection
        ? {
            ...this.genomeBrowser.sequenceSelection,
            ...(Array.isArray(this.genomeBrowser.sequenceSelection.segments) && {
              segments: this.genomeBrowser.sequenceSelection.segments.map(s => ({ ...s })),
            }),
          }
        : { start: null, end: null, active: false };
      viewState.currentSequenceSelection = this.genomeBrowser.currentSequenceSelection
        ? {
            ...this.genomeBrowser.currentSequenceSelection,
            ...(Array.isArray(this.genomeBrowser.currentSequenceSelection.segments) && {
              segments: this.genomeBrowser.currentSequenceSelection.segments.map(s => ({ ...s })),
            }),
          }
        : null;

      // Save positional region highlights (unique per view, session-only)
      viewState.highlights = Array.isArray(this.genomeBrowser.highlights)
        ? this.genomeBrowser.highlights.map(h => ({ ...h }))
        : [];

      // Save sidebar panel states (unique per view)
      this.saveSidebarPanelStates(viewState);

      console.log(
        `Saved state for view: ${this.activeViewId} at position ${viewState.currentChromosome}:${viewState.currentPosition.start}-${viewState.currentPosition.end}`
      );

      // Persist to ConfigManager if enabled
      this.persistViewState();
    } catch (error) {
      console.error('Error saving view state:', error);
    }
  }

  /**
   * Restore genome browser state from view
   */
  restoreViewState(viewId) {
    const viewState = this.viewStates.get(viewId);
    if (!viewState) return;

    try {
      // Restore position-specific state (unique per view)
      this.genomeBrowser.currentChromosome = viewState.currentChromosome;
      this.genomeBrowser.currentPosition = { ...viewState.currentPosition };

      // Restore shared data (same across all views - ensure all views see latest data)
      this.genomeBrowser.currentSequence = viewState.currentSequence;
      this.genomeBrowser.currentAnnotations = viewState.currentAnnotations;
      this.genomeBrowser.currentVariants = viewState.currentVariants;
      this.genomeBrowser.currentWIGTracks = viewState.currentWIGTracks;
      this.genomeBrowser.wigTrackOrder = viewState.wigTrackOrder || [];
      this.genomeBrowser.loadedFiles = viewState.loadedFiles;
      this.genomeBrowser.annotationTracks = viewState.annotationTracks || [];

      // Restore UI state
      this.restoreSidebarVisibility(viewState);

      // Restore track management state (independent per view)
      if (viewState.trackVisibility) {
        this.genomeBrowser.trackVisibility = { ...viewState.trackVisibility };
      }

      this.restoreVisibleTracks(viewState);
      if (viewState.featureVisibility) {
        this.genomeBrowser.featureVisibility = { ...viewState.featureVisibility };
        this.genomeBrowser.geneFilters = { ...viewState.featureVisibility }; // Keep in sync
      }
      this.syncFeatureFilterCheckboxes();

      // Restore track renderer states (independent per view)
      if (this.genomeBrowser.trackRenderer && viewState.trackSettings) {
        this.genomeBrowser.trackRenderer.trackSettings = this.deepCopyTrackSettings(viewState.trackSettings);
        if (viewState.headerStates) {
          // Handle both Map and Object formats for backward compatibility
          if (viewState.headerStates instanceof Map) {
            this.genomeBrowser.trackRenderer.headerStates = new Map(viewState.headerStates);
          } else if (typeof viewState.headerStates === 'object') {
            // Convert from persisted object format back to Map
            this.genomeBrowser.trackRenderer.headerStates = new Map(Object.entries(viewState.headerStates));
          }
        }

        // Sync circular mode to NavigationManager for proper view isolation
        const circularMode = viewState.trackSettings?.genes?.circularMode || false;
        if (this.genomeBrowser.navigationManager) {
          this.genomeBrowser.navigationManager.setCircularMode(circularMode);
        }
      }
      this.syncSequenceDisplayForRestoredView();

      // Restore plasmid display state and mode before sequence panel collapse/dock layout
      this.genomeBrowser.plasmidView?.restoreViewState?.(viewState);
      this.genomeBrowser.plasmidView?.refresh?.();
      this.restoreSequencePanelCollapse(viewState);
      this.genomeBrowser.uiManager?.updateSequencePanelLayout?.();

      // Restore selected items (unique per view)
      this.genomeBrowser.selectedGene = viewState.selectedGene;
      this.genomeBrowser.selectedRead = viewState.selectedRead;
      this.genomeBrowser.sequenceSelection = viewState.sequenceSelection
        ? {
            ...viewState.sequenceSelection,
            ...(Array.isArray(viewState.sequenceSelection.segments) && {
              segments: viewState.sequenceSelection.segments.map(s => ({ ...s })),
            }),
          }
        : { start: null, end: null, active: false };
      this.genomeBrowser.currentSequenceSelection = viewState.currentSequenceSelection
        ? {
            ...viewState.currentSequenceSelection,
            ...(Array.isArray(viewState.currentSequenceSelection.segments) && {
              segments: viewState.currentSequenceSelection.segments.map(s => ({ ...s })),
            }),
          }
        : null;
      this.genomeBrowser.plasmidView?.updateSelectionOverlay?.();
      this.genomeBrowser.updateCopyButtonState?.();

      // Restore positional region highlights (unique per view, session-only).
      // The subsequent refreshCurrentView() repaints them via displayGenomeView.
      this.genomeBrowser.highlights = Array.isArray(viewState.highlights)
        ? viewState.highlights.map(h => ({ ...h }))
        : [];

      // Synchronize UI checkboxes with the restored visibility state
      if (this.genomeBrowser.updateTrackVisibilityUI) {
        this.genomeBrowser.updateTrackVisibilityUI();
      }

      // Restore sidebar panel states (unique per view)
      this.restoreSidebarPanelStates(viewState);

      // Update chromosome selector to match view state
      const chromosomeSelect = document.getElementById('chromosomeSelect');
      if (chromosomeSelect && viewState.currentChromosome) {
        chromosomeSelect.value = viewState.currentChromosome;
      }

      // Update track visibility controls in UI
      this.updateTrackVisibilityControls();

      // Note: Track order is now handled directly by displayGenomeView
      // which uses the viewState.trackOrder as its primary source of truth.

      // Refresh the display if there's genome data
      if (viewState.currentSequence && viewState.currentChromosome) {
        this.genomeBrowser.refreshCurrentView();

        // Update circular mode button after view refresh rebuilds the DOM
        // Use setTimeout to ensure the DOM is fully updated
        setTimeout(() => {
          if (this.genomeBrowser.trackRenderer?.updateCircularModeButton) {
            this.genomeBrowser.trackRenderer.updateCircularModeButton();
          }
        }, 50);
      }

      console.log(
        `Restored state for view: ${viewId} at position ${viewState.currentChromosome}:${viewState.currentPosition.start}-${viewState.currentPosition.end}`
      );
    } catch (error) {
      console.error('Error restoring view state:', error);
    }
  }

  /**
   * Update view title
   */
  updateViewTitle(viewId, newTitle) {
    const viewElement = this.views.get(viewId);
    if (viewElement) {
      const titleElement = viewElement.querySelector('.view-title');
      if (titleElement) {
        titleElement.textContent = newTitle;
      }
    }

    const viewState = this.viewStates.get(viewId);
    if (viewState) {
      viewState.title = newTitle;
    }
  }

  /**
   * Update current view title based on position (called when user navigates)
   * @param {string} chromosome - Chromosome name
   * @param {number} start - Start position (1-based)
   * @param {number} end - End position
   * @param {object} options - Optional parameters
   * @param {string} options.source - Navigation source: 'ruler', 'zoom', 'drag', 'navigation', etc.
   */
  updateCurrentViewPosition(chromosome, start, end, options = {}) {
    if (!this.activeViewId) return;

    const { source = 'unknown' } = options;
    this.genomeBrowser.activityLog?.position(source, chromosome, start, end);
    const viewState = this.viewStates.get(this.activeViewId);

    // Check if current title is in gene name mode (mode 2)
    const isGeneNameMode = viewState && viewState.title && viewState.title.startsWith('Gene: ');

    // Only override gene name titles when navigation comes from the ruler
    // For zoom, drag, and other navigation methods, preserve the gene name
    if (isGeneNameMode && source !== 'ruler') {
      // Update position in state but keep the gene name title
      if (viewState) {
        viewState.currentChromosome = chromosome;
        viewState.currentPosition = { start, end };
        viewState.lastAccessedAt = new Date();
      }

      // Still update position visualization and cache
      this.updateViewPositionVisualization(this.activeViewId, chromosome, start, end);
      if (this.cacheSettings.enabled) {
        this.clearViewCache(this.activeViewId);
      }
      this.updateCurrentViewTrackState();

      console.log(`Preserved gene name title for view ${this.activeViewId} during ${source} navigation`);
      return;
    }

    // Generate position-based title (mode 1)
    const positionTitle = `${chromosome}:${start.toLocaleString()}-${end.toLocaleString()}`;

    // Update current view title
    this.updateViewTitle(this.activeViewId, positionTitle);

    // Update view state position
    if (viewState) {
      viewState.currentChromosome = chromosome;
      viewState.currentPosition = { start, end };
      viewState.lastAccessedAt = new Date();
    }

    // Update position visualization
    this.updateViewPositionVisualization(this.activeViewId, chromosome, start, end);

    // Clear cache for this view since position changed
    if (this.cacheSettings.enabled) {
      this.clearViewCache(this.activeViewId);
    }

    // Also update track visibility and settings in view state
    this.updateCurrentViewTrackState();

    console.log(`Updated view ${this.activeViewId} position to: ${positionTitle} (source: ${source})`);
  }

  /**
   * Update current view's track state when changes occur
   */
  updateCurrentViewTrackState() {
    if (!this.activeViewId) return;

    const viewState = this.viewStates.get(this.activeViewId);
    if (!viewState) return;

    try {
      // Update track visibility
      if (this.genomeBrowser.trackVisibility) {
        viewState.trackVisibility = { ...this.genomeBrowser.trackVisibility };
      }

      if (this.genomeBrowser.visibleTracks) {
        viewState.visibleTracks = new Set(this.genomeBrowser.visibleTracks);
      }

      // Update feature visibility
      if (this.genomeBrowser.geneFilters) {
        viewState.featureVisibility = { ...this.genomeBrowser.geneFilters };
      } else if (this.genomeBrowser.featureVisibility) {
        viewState.featureVisibility = { ...this.genomeBrowser.featureVisibility };
      }

      // Update track settings
      if (this.genomeBrowser.trackRenderer) {
        viewState.trackSettings = this.captureTrackSettingsSnapshot();
      }

      // Update track order - ensure we get the most current order
      const currentTrackOrder = this.getTrackOrder();
      // Only update if we actually got a valid order from DOM
      if (currentTrackOrder && currentTrackOrder.length > 0) {
        viewState.trackOrder = currentTrackOrder;
        console.log(`Updated track order for view ${this.activeViewId}:`, currentTrackOrder);
      } else {
        console.log(
          `No tracks found in DOM for view ${this.activeViewId}, keeping existing order:`,
          viewState.trackOrder
        );
      }

      // Update header states
      if (this.genomeBrowser.trackRenderer && this.genomeBrowser.trackRenderer.headerStates) {
        viewState.headerStates = new Map(this.genomeBrowser.trackRenderer.headerStates);
      }

      viewState.lastAccessedAt = new Date();

      console.log(`Updated track state for view: ${this.activeViewId}`);
    } catch (error) {
      console.error('Error updating view track state:', error);
    }
  }

  /**
   * Create a new view for a specific gene or position
   */
  createViewForPosition(chromosome, start, end, title = null) {
    if (!title) {
      title = `${chromosome}:${start.toLocaleString()}-${end.toLocaleString()}`;
    }

    const specificPosition = { chromosome, start: start - 1, end }; // Convert to 0-based internally
    return this.createNewView(title, specificPosition);
  }

  /**
   * Create a new view focused on a specific gene
   */
  createViewForGene(gene, padding = 500, title = null) {
    const newStart = Math.max(0, gene.start - padding);
    const newEnd = gene.end + padding;
    const finalTitle = title || `Gene: ${gene.name || gene.id || 'Unknown'}`;

    return this.createViewForPosition(
      gene.chromosome || this.genomeBrowser.currentChromosome,
      newStart + 1,
      newEnd,
      finalTitle
    );
  }

  /**
   * Set view loading state
   */
  setViewLoading(viewId, isLoading) {
    const viewElement = this.views.get(viewId);
    if (viewElement) {
      if (isLoading) {
        viewElement.classList.add('loading');
      } else {
        viewElement.classList.remove('loading');
      }
    }

    const viewState = this.viewStates.get(viewId);
    if (viewState) {
      viewState.isLoading = isLoading;
    }
  }

  /**
   * Scroll view into view
   */
  scrollViewIntoView(viewElement) {
    if (!viewElement) return;

    const container = this.viewContainer;
    const containerRect = container.getBoundingClientRect();
    const viewRect = viewElement.getBoundingClientRect();

    if (viewRect.left < containerRect.left) {
      container.scrollLeft -= containerRect.left - viewRect.left + 20;
    } else if (viewRect.right > containerRect.right) {
      container.scrollLeft += viewRect.right - containerRect.right + 20;
    }
  }

  /**
   * Get current active view state
   */
  getCurrentViewState() {
    return this.viewStates.get(this.activeViewId);
  }

  /**
   * Handle track visibility change (called from UI)
   */
  onTrackVisibilityChanged() {
    this.updateCurrentViewTrackState();
    // Clear cache since track state changed
    if (this.cacheSettings.enabled && this.activeViewId) {
      this.clearViewCache(this.activeViewId);
    }
  }

  /**
   * Handle track settings change (called from settings modals)
   */
  onTrackSettingsChanged() {
    this.genomeBrowser.activityLog?.record('tracks', 'success', { action: 'trackSettings' });
    this.updateCurrentViewTrackState();
    // Clear cache since track settings changed
    if (this.cacheSettings.enabled && this.activeViewId) {
      this.clearViewCache(this.activeViewId);
    }
  }

  /**
   * Handle track order change specifically (called after drag & drop)
   */
  onTrackOrderChanged(newOrder) {
    if (!this.activeViewId) return;

    const viewState = this.viewStates.get(this.activeViewId);
    if (!viewState) return;

    try {
      // Normalize track order to ensure consistent keys (e.g. 'wig' -> 'wigTracks')
      const normalizedOrder = newOrder.map(type => this._trackTypeMap[type] || type);

      // Update track order immediately with the provided order
      viewState.trackOrder = [...normalizedOrder];
      viewState.lastAccessedAt = new Date();

      console.log(`Track order updated for view ${this.activeViewId}:`, normalizedOrder);

      // Clear cache since track order changed
      if (this.cacheSettings.enabled) {
        this.clearViewCache(this.activeViewId);
      }
    } catch (error) {
      console.error('Error updating track order for view:', error);
    }
  }

  /**
   * Called when a track is resized in the UI
   */
  onTrackSizeChanged(trackType, height) {
    if (!this.activeViewId) return;

    const viewState = this.viewStates.get(this.activeViewId);
    if (!viewState) return;

    // Normalize track type
    const normalizedType = this._trackTypeMap[trackType] || trackType;

    if (!viewState.trackSizes) viewState.trackSizes = {};
    viewState.trackSizes[normalizedType] = height;

    console.log(`Track size updated for view ${this.activeViewId}: ${normalizedType} = ${height}`);
  }

  /**
   * Get all view information
   */
  getAllViews() {
    return Array.from(this.views.keys()).map(viewId => {
      const viewState = this.viewStates.get(viewId);
      return {
        id: viewId,
        title: viewState?.title || 'Unknown',
        isActive: viewId === this.activeViewId,
        isLoading: viewState?.isLoading || false,
        hasGenomeData: !!viewState?.currentSequence,
      };
    });
  }

  /**
   * Handle initial genome loading (updates all existing views with genome data)
   */
  onGenomeLoaded(genomeData, filename) {
    this.invalidateSearchResults(true);
    this.clearAllCache();
    if (filename) {
      this.genomeBrowser.loadedGenomePath = filename;
      if (typeof this.genomeBrowser.updateAppTitle === 'function') {
        this.genomeBrowser.updateAppTitle();
      }
      // Checkpoints are per genome file; show this genome's list
      if (typeof this.genomeBrowser.checkpointManager?.refresh === 'function') {
        this.genomeBrowser.checkpointManager.refresh();
      }
    }

    // Update all existing views with the new genome data
    this.viewStates.forEach((viewState, viewId) => {
      // Update genome data in all views
      viewState.genomeData = genomeData;
      viewState.currentSequence = genomeData;
      viewState.currentAnnotations = this.genomeBrowser.currentAnnotations;
      viewState.plasmidViewOpen = false;
      viewState.lastAccessedAt = new Date();
    });

    // If this is the first genome being loaded and current view is "Welcome",
    // update it with an appropriate initial position
    if (this.activeViewId) {
      const activeState = this.viewStates.get(this.activeViewId);
      if (activeState && activeState.title === 'Welcome') {
        // Set initial position for the welcome view
        const firstChr = Object.keys(genomeData)[0];
        if (firstChr) {
          const chrLength = genomeData[firstChr].length;
          const initialEnd = Math.min(1000, chrLength);
          this.updateCurrentViewPosition(firstChr, 1, initialEnd, { source: 'navigation' });
        }
      }
    }

    console.log(`Updated all views with new genome data from: ${filename}`);

    // FileManager publishes the registry binding after the entire import succeeds.
    const genomeName = filename
      ? String(filename).replace(/\\/g, '/').split('/').filter(Boolean).pop()
      : Object.keys(genomeData)[0] || 'Unknown';
    // Stash on the app so late-starting/reconnecting consumers (e.g. MCPBridge) can resync
    this.genomeBrowser.currentGenomeName = genomeName;
    // Also notify standalone MCP Bridge if available
    if (window.mcpBridge) {
      window.mcpBridge.reportGenomeLoaded(genomeName);
    }

    // Update position visualizations for all views
    this.updateAllViewVisualizations();
  }

  /**
   * Handle loading of additional files (VCF, BAM, WIG) - share across all views
   */
  onAdditionalFileLoaded(fileType, fileData, filename) {
    // Update all existing views with the new file data
    this.viewStates.forEach((viewState, viewId) => {
      switch (fileType) {
        case 'variant':
        case 'vcf':
          viewState.currentVariants = this.genomeBrowser.currentVariants;
          break;
        case 'reads':
        case 'bam':
        case 'sam':
          // ReadsManager is shared, so just update the reference
          viewState.readsManager = this.genomeBrowser.readsManager;
          break;
        case 'wig':
          viewState.currentWIGTracks = this.genomeBrowser.currentWIGTracks;
          viewState.wigTrackOrder = this.genomeBrowser.wigTrackOrder || [];
          break;
      }

      // Update loadedFiles list
      viewState.loadedFiles = this.genomeBrowser.loadedFiles;
      viewState.lastAccessedAt = new Date();
    });

    console.log(`Updated all views with new ${fileType} data from: ${filename}`);
  }

  searchRevision() {
    const b = this.genomeBrowser;
    return JSON.stringify([b.genomeLoadId, b.directEditSession?.revision]);
  }

  invalidateSearchResults(reload = false) {
    // A query may cover several records. Invalidate the whole document, never a sibling genome tab.
    const navigation = this.genomeBrowser.navigationManager;
    const query = this.getCurrentViewState()?.searchQuery;
    const active = navigation?.searchResults?.length;
    if (active) {
      navigation.clearSearchResults();
      navigation.clearSearchHighlights();
    }
    this.genomeBrowser.advancedSearchManager?.invalidateResults?.();
    for (const [id, state] of this.viewStates) {
      if (!reload && !state.searchResults?.length && !(active && id === this.activeViewId)) continue;
      state.searchResults = [];
      state.searchRevision = null;
      if (reload) state.searchQuery = '';
      else if (id === this.activeViewId) state.searchQuery = query;
      state.searchExpired = Boolean(state.searchQuery);
      if (state.sidebarPanels) state.sidebarPanels.searchResultsSection = { visible: false, content: null };
    }
    if (active && !reload) this.showExpiredSearch(this.getCurrentViewState());
  }

  showExpiredSearch(state) {
    if (!state?.searchExpired) return;
    const input = document.getElementById('searchInput');
    if (input) input.value = state.searchQuery;
    this.genomeBrowser.updateStatus?.('Content changed. Search again.');
  }

  /**
   * Update the search results for the current view
   */
  updateCurrentViewSearchResults(results, query = '') {
    if (!this.activeViewId) return;

    const viewState = this.viewStates.get(this.activeViewId);
    if (!viewState) return;

    viewState.searchRevision = this.searchRevision();
    viewState.searchExpired = false;
    viewState.searchResults = [...results];
    viewState.searchQuery = query;
    viewState.lastAccessedAt = new Date();
  }

  /**
   * Get the search results for the current view
   */
  getCurrentViewSearchResults() {
    if (!this.activeViewId) return [];

    const viewState = this.viewStates.get(this.activeViewId);
    if (!viewState) return [];

    return viewState.searchRevision === this.searchRevision() ? viewState.searchResults : [];
  }

  /**
   * Cache current view content
   *
   * The live nodes are moved into a DocumentFragment instead of being
   * serialized to HTML. Re-parsing an HTML string produces fresh elements that
   * have lost every listener TrackRenderer/NavigationManager bound to them, so
   * a view restored that way could no longer be dragged and its features could
   * not be clicked (document-level handlers such as wheel zoom kept working,
   * which is what made the breakage look partial). Moving the original nodes
   * keeps listeners, canvas bitmaps and inline styling intact.
   */
  cacheViewContent(viewId) {
    if (!this.cacheSettings.enabled) return;

    const genomeViewer = document.getElementById('genomeViewer');
    if (!genomeViewer) return;

    // In plasmid mode the retained linear tracks may describe an earlier viewport.
    if (genomeViewer.hidden || !genomeViewer.firstChild) {
      this.viewCache.delete(viewId);
      if (genomeViewer.hidden) genomeViewer.replaceChildren();
      return;
    }

    // Scroll offsets reset while nodes live outside the document, so record
    // them against the very elements that will be re-attached later.
    const scrollPositions = [];
    genomeViewer.querySelectorAll('div').forEach(element => {
      if (element.scrollTop || element.scrollLeft) {
        scrollPositions.push({ element, top: element.scrollTop, left: element.scrollLeft });
      }
    });

    const fragment = document.createDocumentFragment();
    while (genomeViewer.firstChild) {
      fragment.appendChild(genomeViewer.firstChild);
    }

    // Store in cache
    this.viewCache.set(viewId, {
      fragment,
      scrollPositions,
      timestamp: Date.now(),
      viewId: viewId,
      position: this.viewStates.get(viewId)?.currentPosition
        ? { ...this.viewStates.get(viewId).currentPosition }
        : null,
    });

    // Enforce cache size limit
    this.enforeCacheLimit();

    console.log(`Cached content for view: ${viewId}`);
  }

  /**
   * Restore view content from cache
   */
  restoreFromCache(viewId) {
    if (!this.cacheSettings.enabled) return false;

    const cached = this.viewCache.get(viewId);
    if (!cached) return false;

    // A fragment is emptied when its children are moved back into the document,
    // so an entry without children can no longer be replayed
    if (!cached.fragment || !cached.fragment.firstChild) {
      this.viewCache.delete(viewId);
      return false;
    }

    // Check if cache is still valid (not expired)
    if (Date.now() - cached.timestamp > this.cacheSettings.cacheTimeout) {
      this.viewCache.delete(viewId);
      return false;
    }

    // Verify the cached position matches current view state
    const viewState = this.viewStates.get(viewId);
    if (!viewState || !cached.position) return false;

    if (
      cached.position.start !== viewState.currentPosition?.start ||
      cached.position.end !== viewState.currentPosition?.end
    ) {
      // Position changed, cache is invalid
      this.viewCache.delete(viewId);
      return false;
    }

    // Restore cached content
    const genomeViewer = document.getElementById('genomeViewer');
    if (genomeViewer) {
      // Moving the fragment's children back re-attaches the original elements
      // together with their event listeners
      genomeViewer.replaceChildren(cached.fragment);

      // The entry is now spent; the next switch away re-caches the live nodes
      this.viewCache.delete(viewId);

      cached.scrollPositions.forEach(({ element, top, left }) => {
        if (element.isConnected) {
          element.scrollTop = top;
          element.scrollLeft = left;
        }
      });

      // Restore UI state from view state
      this.restoreUIStateOnly(viewId);

      return true;
    }

    return false;
  }

  /**
   * Restore only UI state without full rendering
   */
  restoreUIStateOnly(viewId) {
    const viewState = this.viewStates.get(viewId);
    if (!viewState) return;

    try {
      // Restore basic genome browser state
      this.genomeBrowser.currentChromosome = viewState.currentChromosome;
      this.genomeBrowser.currentPosition = { ...viewState.currentPosition };
      this.genomeBrowser.currentSequence = viewState.currentSequence;
      this.genomeBrowser.currentAnnotations = viewState.currentAnnotations;
      this.genomeBrowser.currentVariants = viewState.currentVariants;
      this.genomeBrowser.currentWIGTracks = viewState.currentWIGTracks;
      this.genomeBrowser.wigTrackOrder = viewState.wigTrackOrder || [];

      // Restore sidebar state
      this.restoreSidebarVisibility(viewState);

      // Restore track management state
      if (viewState.trackVisibility) {
        this.genomeBrowser.trackVisibility = { ...viewState.trackVisibility };
      }
      this.restoreVisibleTracks(viewState);
      if (viewState.featureVisibility) {
        this.genomeBrowser.featureVisibility = { ...viewState.featureVisibility };
        this.genomeBrowser.geneFilters = { ...viewState.featureVisibility }; // Keep in sync
      }
      this.syncFeatureFilterCheckboxes();

      // Synchronize UI checkboxes with the restored visibility state
      if (this.genomeBrowser.updateTrackVisibilityUI) {
        this.genomeBrowser.updateTrackVisibilityUI();
      }

      // Restore track renderer states
      if (this.genomeBrowser.trackRenderer && viewState.trackSettings) {
        this.genomeBrowser.trackRenderer.trackSettings = this.deepCopyTrackSettings(viewState.trackSettings);
        if (viewState.headerStates) {
          this.genomeBrowser.trackRenderer.headerStates = new Map(viewState.headerStates);
        }
      }
      this.syncSequenceDisplayForRestoredView();
      this.genomeBrowser.plasmidView?.restoreViewState?.(viewState);
      this.genomeBrowser.plasmidView?.refresh?.();
      this.restoreSequencePanelCollapse(viewState);
      this.genomeBrowser.uiManager?.updateSequencePanelLayout?.();

      // Update chromosome selector
      const chromosomeSelect = document.getElementById('chromosomeSelect');
      if (chromosomeSelect && viewState.currentChromosome) {
        chromosomeSelect.value = viewState.currentChromosome;
      }

      // Restore selected items
      this.genomeBrowser.selectedGene = viewState.selectedGene;
      this.genomeBrowser.selectedRead = viewState.selectedRead;
      this.genomeBrowser.sequenceSelection = viewState.sequenceSelection
        ? {
            ...viewState.sequenceSelection,
            ...(Array.isArray(viewState.sequenceSelection.segments) && {
              segments: viewState.sequenceSelection.segments.map(s => ({ ...s })),
            }),
          }
        : { start: null, end: null, active: false };
      this.genomeBrowser.currentSequenceSelection = viewState.currentSequenceSelection
        ? {
            ...viewState.currentSequenceSelection,
            ...(Array.isArray(viewState.currentSequenceSelection.segments) && {
              segments: viewState.currentSequenceSelection.segments.map(s => ({ ...s })),
            }),
          }
        : null;
      this.genomeBrowser.plasmidView?.updateSelectionOverlay?.();
      this.genomeBrowser.updateCopyButtonState?.();

      // Sidebar panels live outside #genomeViewer, so the cached DOM does not
      // carry them; without this the previous view's panels stay on screen.
      this.restoreSidebarPanelStates(viewState);

      // Update track visibility controls in UI
      this.updateTrackVisibilityControls();

      // The docked sequence panel and the statistics box live outside
      // #genomeViewer, so the cached track DOM alone would leave them showing
      // the previous view's window.
      const chromosome = viewState.currentChromosome;
      const sequence = chromosome ? this.genomeBrowser.currentSequence?.[chromosome] : null;
      if (sequence) {
        this.genomeBrowser.plasmidView?.refresh();
        this.genomeBrowser.updateStatistics?.(chromosome, sequence);
        this.genomeBrowser.handleBottomSequencePanel?.(chromosome, sequence);
      }

      // Force update rulers with correct position
      this.updateRulersForPosition(viewState.currentChromosome, viewState.currentPosition);

      console.log(`Restored UI state for view: ${viewId}`);
    } catch (error) {
      console.error('Error restoring UI state from cache:', error);
    }
  }

  /**
   * Get current track display order from sidebar track controls
   */
  getTrackOrder() {
    // Get track order from sidebar track controls for better consistency
    const trackControlsContainer = document.querySelector('.track-controls');
    if (!trackControlsContainer) {
      // Fallback to genome viewer if sidebar is not available
      return this.getTrackOrderFromGenomeViewer();
    }

    const trackItems = trackControlsContainer.querySelectorAll('.track-control-item');
    const trackOrder = [];

    trackItems.forEach(item => {
      const checkbox = item.querySelector('input[type="checkbox"]');
      if (checkbox && checkbox.value) {
        trackOrder.push(checkbox.value);
      }
    });

    // Return sidebar order if found, otherwise fallback
    return trackOrder.length > 0 ? trackOrder : this.getTrackOrderFromGenomeViewer();
  }

  /**
   * Get track order from genome viewer DOM (fallback method)
   */
  getTrackOrderFromGenomeViewer() {
    const genomeViewer = document.getElementById('genomeViewer');
    if (!genomeViewer) return ['genes', 'gc', 'variants', 'reads', 'proteins', 'sequence'];

    const tracks = genomeViewer.querySelectorAll('[class*="-track"]');
    const trackOrder = [];

    tracks.forEach(track => {
      // Extract track type from class name
      for (const className of track.classList) {
        if (className.endsWith('-track') && !className.startsWith('track-')) {
          const trackType = className.replace('-track', '');
          const normalizedType = this._trackTypeMap[trackType] || trackType;
          if (!trackOrder.includes(normalizedType)) {
            trackOrder.push(normalizedType);
          }
          break;
        }
      }
    });

    // Fallback to default order if no tracks found
    return trackOrder.length > 0 ? trackOrder : ['genes', 'gc', 'variants', 'reads', 'proteins', 'sequence'];
  }

  /**
   * Apply track order to the displayed tracks
   */
  applyTrackOrder(trackOrder) {
    try {
      // Apply order to sidebar first
      this.applySidebarTrackOrder(trackOrder);

      // Then apply order to genome viewer tracks
      this.applyGenomeViewerTrackOrder(trackOrder);

      console.log('Applied track order to both sidebar and genome viewer:', trackOrder);
    } catch (error) {
      console.error('Error applying track order:', error);
    }
  }

  /**
   * Apply track order to sidebar track controls
   */
  applySidebarTrackOrder(trackOrder) {
    const trackControlsContainer = document.querySelector('.track-controls');
    if (!trackControlsContainer) return;

    const trackItems = {};

    // Collect existing track control items
    trackControlsContainer.querySelectorAll('.track-control-item').forEach(item => {
      const checkbox = item.querySelector('input[type="checkbox"]');
      if (checkbox && checkbox.value) {
        trackItems[checkbox.value] = item;
      }
    });

    // Reorder track control items according to the specified order
    trackOrder.forEach(trackType => {
      if (trackItems[trackType]) {
        trackControlsContainer.appendChild(trackItems[trackType]);
      }
    });

    console.log('Applied sidebar track order:', trackOrder);
  }

  /**
   * Apply track order to genome viewer tracks
   */
  applyGenomeViewerTrackOrder(trackOrder) {
    const genomeViewer = document.getElementById('genomeViewer');
    if (!genomeViewer) return;

    const tracks = {};

    // Collect all current tracks
    genomeViewer.querySelectorAll('[class*="-track"]').forEach(track => {
      for (const className of track.classList) {
        if (className.endsWith('-track') && !className.startsWith('track-')) {
          const trackType = className.replace('-track', '');
          tracks[trackType] = track;
          break;
        }
      }
    });

    // Reorder tracks according to the stored order
    trackOrder.forEach(trackType => {
      if (tracks[trackType]) {
        genomeViewer.appendChild(tracks[trackType]);
      }
    });

    console.log('Applied genome viewer track order:', trackOrder);
  }

  /**
   * Initialize drag-and-drop functionality for track reordering
   */
  initializeTrackDragAndDrop() {
    console.log('🔧 [GenomeViewManager] Initializing track drag-and-drop functionality');

    // Wait a short time for DOM to be ready
    setTimeout(() => {
      this.setupTrackDragAndDrop();
    }, 100);
  }

  /**
   * Setup drag-and-drop for track control items
   */
  setupTrackDragAndDrop() {
    const trackControlsContainer = document.querySelector('.track-controls');
    if (!trackControlsContainer) {
      console.warn('🔧 [GenomeViewManager] Track controls container not found for drag-and-drop setup');
      return;
    }

    let draggedElement = null;

    let dropIndicator = null;

    // Create drop indicator element
    const createDropIndicator = () => {
      if (!dropIndicator) {
        dropIndicator = document.createElement('div');
        dropIndicator.className = 'track-drop-indicator';
        dropIndicator.style.cssText = `
                    height: 3px;
                    background: #1a73e8;
                    border-radius: 2px;
                    margin: 2px 0;
                    opacity: 0.8;
                    transition: all 0.2s ease;
                    box-shadow: 0 0 4px rgba(26, 115, 232, 0.5);
                `;
      }
      return dropIndicator;
    };

    // Remove drop indicator
    const removeDropIndicator = () => {
      if (dropIndicator && dropIndicator.parentNode) {
        dropIndicator.parentNode.removeChild(dropIndicator);
      }
    };

    // Get drop position (above, below, or swap)
    const getDropPosition = (targetElement, clientY) => {
      const rect = targetElement.getBoundingClientRect();
      const elementHeight = rect.height;
      const relativeY = clientY - rect.top;

      // Define zones: top 25%, middle 50%, bottom 25%
      const topZone = elementHeight * 0.25;
      const bottomZone = elementHeight * 0.75;

      if (relativeY < topZone) {
        return 'above';
      } else if (relativeY > bottomZone) {
        return 'below';
      } else {
        return 'swap';
      }
    };

    // Add drag functionality to all track control items
    const trackItems = trackControlsContainer.querySelectorAll('.track-control-item');
    trackItems.forEach((item, index) => {
      // Make the item draggable
      item.setAttribute('draggable', 'true');
      item.dataset.originalIndex = index;

      // Add drag handles (visual indicator)
      this.addDragHandle(item);

      // Drag start event
      item.addEventListener('dragstart', e => {
        draggedElement = item;

        // Visual feedback
        item.classList.add('dragging');
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/html', item.outerHTML);

        console.log('🔧 [GenomeViewManager] Started dragging track:', item.querySelector('span').textContent);
      });

      // Drag end event
      item.addEventListener('dragend', e => {
        item.classList.remove('dragging');

        // Clean up visual feedback
        trackControlsContainer.querySelectorAll('.track-control-item').forEach(el => {
          el.classList.remove('drag-over', 'drag-above', 'drag-below', 'drag-swap');
        });

        // Remove drop indicator
        removeDropIndicator();

        console.log('🔧 [GenomeViewManager] Finished dragging track');
      });

      // Drag over event (for drop zones)
      item.addEventListener('dragover', e => {
        if (draggedElement && draggedElement !== item) {
          e.preventDefault();

          const dropPosition = getDropPosition(item, e.clientY);

          // Remove existing classes
          item.classList.remove('drag-above', 'drag-below', 'drag-swap');

          // Add appropriate class based on position
          if (dropPosition === 'above') {
            item.classList.add('drag-above');
            // Show drop indicator above
            removeDropIndicator();
            const indicator = createDropIndicator();
            item.parentNode.insertBefore(indicator, item);
          } else if (dropPosition === 'below') {
            item.classList.add('drag-below');
            // Show drop indicator below
            removeDropIndicator();
            const indicator = createDropIndicator();
            item.parentNode.insertBefore(indicator, item.nextSibling);
          } else {
            item.classList.add('drag-swap');
            removeDropIndicator();
          }
        }
      });

      // Drag leave event
      item.addEventListener('dragleave', e => {
        // Only remove classes if mouse leaves the element completely
        const rect = item.getBoundingClientRect();
        const { clientX, clientY } = e;

        if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) {
          item.classList.remove('drag-above', 'drag-below', 'drag-swap');
        }
      });

      // Drop event
      item.addEventListener('drop', e => {
        e.preventDefault();

        if (draggedElement && draggedElement !== item) {
          const dropPosition = getDropPosition(item, e.clientY);
          const draggedIndex = Array.from(trackControlsContainer.children).indexOf(draggedElement);
          const targetIndex = Array.from(trackControlsContainer.children).indexOf(item);

          console.log(
            `🔧 [GenomeViewManager] Drop operation: ${dropPosition}, draggedIndex: ${draggedIndex}, targetIndex: ${targetIndex}`
          );

          if (dropPosition === 'above') {
            // Insert above target element
            item.parentNode.insertBefore(draggedElement, item);
          } else if (dropPosition === 'below') {
            // Insert below target element
            item.parentNode.insertBefore(draggedElement, item.nextSibling);
          } else {
            // Swap positions
            const nextSibling = draggedElement.nextSibling;
            const parent = draggedElement.parentNode;

            // Move target to dragged element's position
            parent.insertBefore(item, draggedElement);

            // Move dragged element to target's original position
            if (nextSibling) {
              parent.insertBefore(draggedElement, nextSibling);
            } else {
              parent.appendChild(draggedElement);
            }
          }

          // Update track order and apply changes
          const newTrackOrder = this.getTrackOrder();
          this.onTrackOrderChanged(newTrackOrder);

          // Force genome viewer to re-render tracks in new order
          this.genomeBrowser.refreshCurrentView();
        }

        // Clean up visual feedback
        item.classList.remove('drag-above', 'drag-below', 'drag-swap');
        removeDropIndicator();
      });
    });

    console.log(
      '✅ [GenomeViewManager] Enhanced track drag-and-drop functionality initialized for',
      trackItems.length,
      'items'
    );
  }

  /**
   * Add drag handle to track control item
   */
  addDragHandle(item) {
    // Check if drag handle already exists
    if (item.querySelector('.drag-handle')) return;

    const dragHandle = document.createElement('div');
    dragHandle.className = 'drag-handle';
    dragHandle.innerHTML = '⋮⋮';
    dragHandle.title = 'Drag to reorder';

    // Style the drag handle
    dragHandle.style.cssText = `
            cursor: grab;
            color: #999;
            margin-right: 8px;
            font-size: 16px;
            line-height: 1;
            user-select: none;
            opacity: 0.6;
            transition: opacity 0.2s ease;
        `;

    // Add hover effect
    dragHandle.addEventListener('mouseenter', () => {
      dragHandle.style.opacity = '1';
      dragHandle.style.cursor = 'grab';
    });

    dragHandle.addEventListener('mouseleave', () => {
      dragHandle.style.opacity = '0.6';
    });

    // Insert at the beginning of the item
    item.insertBefore(dragHandle, item.firstChild);
  }

  /**
   * Persist current view state to ConfigManager
   */
  async persistViewState() {
    if (!this.isPersistenceEnabled || !this.configManager || !this.activeViewId) {
      return;
    }

    try {
      const viewState = this.viewStates.get(this.activeViewId);
      if (viewState) {
        // Create a clean copy for persistence (remove non-serializable data)
        const persistableState = {
          ...viewState,
          // Convert Set/Map to serializable types for JSON persistence
          visibleTracks: viewState.visibleTracks ? Array.from(viewState.visibleTracks) : undefined,
          activeTrackTypes: viewState.activeTrackTypes ? Array.from(viewState.activeTrackTypes) : undefined,
          headerStates: viewState.headerStates ? Object.fromEntries(viewState.headerStates) : {},
        };

        // Remove function references and other non-serializable data
        delete persistableState.readsManager;
        delete persistableState.loadedFiles;
        delete persistableState._plasmidSelectedFeature;

        await this.configManager.setViewState(this.activeViewId, persistableState);
      }
    } catch (error) {
      console.error('Error persisting view state:', error);
    }
  }

  /**
   * Update track visibility controls in the UI
   */
  updateTrackVisibilityControls() {
    try {
      // Update track visibility checkboxes in toolbar if they exist
      const trackTypes = ['genes', 'gc', 'variants', 'reads', 'proteins', 'primers', 'sequence', 'actions', 'blast'];

      trackTypes.forEach(trackType => {
        const checkbox = document.getElementById(`show${trackType.charAt(0).toUpperCase() + trackType.slice(1)}Track`);
        if (
          checkbox &&
          this.genomeBrowser.trackVisibility &&
          Object.prototype.hasOwnProperty.call(this.genomeBrowser.trackVisibility, trackType)
        ) {
          checkbox.checked = this.genomeBrowser.trackVisibility[trackType];
        }

        // Also update any toggle buttons
        const toggleBtn = document.getElementById(
          `toggle${trackType.charAt(0).toUpperCase() + trackType.slice(1)}Track`
        );
        if (toggleBtn && this.genomeBrowser.trackVisibility) {
          const isVisible = this.genomeBrowser.trackVisibility[trackType];
          toggleBtn.classList.toggle('active', isVisible);
          toggleBtn.classList.toggle('inactive', !isVisible);
        }
      });

      // Update sidebar track controls (ensure view independence)
      const sidebarTrackTypes = [
        { type: 'genes', id: 'sidebarTrackGenes' },
        { type: 'gc', id: 'sidebarTrackGC' },
        { type: 'variants', id: 'sidebarTrackVariants' },
        { type: 'reads', id: 'sidebarTrackReads' },
        { type: 'wigTracks', id: 'sidebarTrackWIG' },
        { type: 'proteins', id: 'sidebarTrackProteins' },
        { type: 'primers', id: 'sidebarTrackPrimers' },
        { type: 'sequence', id: 'sidebarTrackSequence' },
        { type: 'sequenceLine', id: 'sidebarTrackSequenceLine' },
        { type: 'actions', id: 'sidebarTrackActions' },
        { type: 'blast', id: 'sidebarTrackBlast' },
      ];

      sidebarTrackTypes.forEach(({ type, id }) => {
        const checkbox = document.getElementById(id);
        if (
          checkbox &&
          this.genomeBrowser.trackVisibility &&
          Object.prototype.hasOwnProperty.call(this.genomeBrowser.trackVisibility, type)
        ) {
          checkbox.checked = this.genomeBrowser.trackVisibility[type];
        }
      });

      // Update feature visibility controls
      if (this.genomeBrowser.featureVisibility) {
        for (const [id, key] of Object.entries(window.WorkspaceActions?.filters || {})) {
          const value = this.genomeBrowser.featureVisibility[key];
          if (value === undefined) continue;
          for (const control of [id, id.replace(/^show/, 'sidebarShow')]) {
            const checkbox = document.getElementById(control);
            if (checkbox) checkbox.checked = value;
          }
        }
      }

      console.log('Updated track visibility controls including sidebar track controls');
    } catch (error) {
      console.error('Error updating track visibility controls:', error);
    }
  }

  /**
   * Update rulers to show correct position for cached views
   */
  updateRulersForPosition(chromosome, position) {
    try {
      // Update main navigation bar ruler
      if (this.genomeBrowser.genomeNavigationBar && this.genomeBrowser.genomeNavigationBar.isVisible) {
        // Force redraw of navigation bar with current position
        this.genomeBrowser.genomeNavigationBar.draw();
      }

      // Update detailed rulers in track content
      const detailedRulers = document.querySelectorAll('.detailed-ruler-container');
      detailedRulers.forEach(rulerContainer => {
        // Update the stored position for this ruler
        if (rulerContainer._position) {
          rulerContainer._position.start = position.start;
          rulerContainer._position.end = position.end;
        }
        rulerContainer._chromosome = chromosome;

        // Trigger redraw with updated position
        if (rulerContainer._setupCanvas) {
          rulerContainer._setupCanvas();
        }
      });

      console.log(`Updated rulers for position: ${chromosome}:${position.start}-${position.end}`);
    } catch (error) {
      console.error('Error updating rulers:', error);
    }
  }

  /**
   * Enforce cache size limit by removing oldest entries
   */
  enforeCacheLimit() {
    if (this.viewCache.size <= this.cacheSettings.maxCacheSize) return;

    // Sort by timestamp and remove oldest entries
    const sortedEntries = Array.from(this.viewCache.entries()).sort((a, b) => a[1].timestamp - b[1].timestamp);

    const toRemove = this.viewCache.size - this.cacheSettings.maxCacheSize;
    for (let i = 0; i < toRemove; i++) {
      this.viewCache.delete(sortedEntries[i][0]);
    }

    console.log(`Removed ${toRemove} entries from view cache`);
  }

  /**
   * Clear cache for a specific view
   */
  clearViewCache(viewId) {
    this.viewCache.delete(viewId);
    console.log(`Cleared cache for view: ${viewId}`);
  }

  /**
   * Clear all view cache
   */
  clearAllCache() {
    this.viewCache.clear();
    console.log('Cleared all view cache');
  }

  /**
   * Update cache settings
   */
  updateCacheSettings(newSettings) {
    this.cacheSettings = { ...this.cacheSettings, ...newSettings };

    // If caching was disabled, clear all cache
    if (!this.cacheSettings.enabled) {
      this.clearAllCache();
    }

    // If cache size was reduced, enforce new limit
    if (newSettings.maxCacheSize) {
      this.enforeCacheLimit();
    }

    // Persist so the choice survives a restart
    if (this.configManager) {
      this.configManager
        .setViewSettings({ cacheSettings: { ...this.cacheSettings } })
        .catch(error => console.error('Failed to save cache settings:', error));
    }

    console.log('Updated cache settings:', this.cacheSettings);
  }

  /**
   * Update position indicator settings
   */
  updatePositionIndicatorSettings(newSettings) {
    this.positionIndicatorSettings = { ...this.positionIndicatorSettings, ...newSettings };

    // Store in ConfigManager if available
    if (this.configManager) {
      this.configManager
        .setViewSettings({
          positionIndicatorSettings: this.positionIndicatorSettings,
        })
        .catch(error => {
          console.error('Failed to save position indicator settings:', error);
        });
    }

    console.log('Position indicator settings updated:', this.positionIndicatorSettings);
  }

  /**
   * Apply position indicator settings to all existing views
   */
  applyPositionIndicatorSettings() {
    // Update CSS custom properties for global styling
    const root = document.documentElement;
    root.style.setProperty('--view-indicator-height', `${this.positionIndicatorSettings.height}px`);
    root.style.setProperty('--view-indicator-opacity', this.positionIndicatorSettings.opacity);
    root.style.setProperty('--view-indicator-border-width', `${this.positionIndicatorSettings.borderWidth}px`);
    root.style.setProperty('--view-track-border-radius', `${this.positionIndicatorSettings.trackBorderRadius}px`);

    // Apply settings to all existing views
    this.views.forEach((viewElement, viewId) => {
      const chromosomeTrack = viewElement.querySelector('.chromosome-track');
      const positionIndicator = viewElement.querySelector('.position-indicator');
      const viewVisualization = viewElement.querySelector('.view-position-visualization');

      if (chromosomeTrack && positionIndicator && viewVisualization) {
        // Update visualization height
        viewVisualization.style.height = `${this.positionIndicatorSettings.height}px`;

        // Update track styling with defaults
        chromosomeTrack.style.borderRadius = `${this.positionIndicatorSettings.trackBorderRadius}px`;

        // Update indicator styling with defaults
        positionIndicator.style.opacity = this.positionIndicatorSettings.opacity;
        positionIndicator.style.borderWidth = `${this.positionIndicatorSettings.borderWidth}px`;

        // Remove/add animation class based on settings
        if (this.positionIndicatorSettings.enableAnimations) {
          viewElement.classList.add('animations-enabled');
        } else {
          viewElement.classList.remove('animations-enabled');
        }

        // If the view has position data, re-apply the visualization
        const viewState = this.viewStates.get(viewId);
        if (viewState && viewState.currentChromosome && viewState.currentPosition) {
          this.updateViewPositionVisualization(
            viewId,
            viewState.currentChromosome,
            viewState.currentPosition.start + 1,
            viewState.currentPosition.end
          );
        }
      }
    });

    console.log('Applied position indicator settings to all views');
  }

  /**
   * Get cache statistics
   */
  getCacheStats() {
    return {
      enabled: this.cacheSettings.enabled,
      size: this.viewCache.size,
      maxSize: this.cacheSettings.maxCacheSize,
      timeout: this.cacheSettings.cacheTimeout,
      entries: Array.from(this.viewCache.entries()).map(([viewId, cache]) => ({
        viewId,
        timestamp: cache.timestamp,
        age: Date.now() - cache.timestamp,
      })),
    };
  }

  /**
   * Initialize modal managers for draggable and resizable functionality
   */
  initializeModalManagers() {
    // Initialize modal managers if they exist
    if (typeof ModalDragManager !== 'undefined') {
      this.modalDragManager = new ModalDragManager();
    }
    if (typeof ResizableModalManager !== 'undefined') {
      this.resizableModalManager = new ResizableModalManager();
    }
  }

  /**
   * Initialize view settings functionality
   */
  initializeViewSettings() {
    // View settings button click
    this.viewSettingsButton.addEventListener('click', () => {
      this.openViewSettingsModal();
    });

    // View settings modal controls
    const modal = document.getElementById('viewSettingsModal');
    const viewCacheEnabled = document.getElementById('viewCacheEnabled');
    document.getElementById('maxCacheSize');
    document.getElementById('cacheTimeout');
    // Not 'clearCacheBtn': that id belongs to General Settings > Caching.
    const clearCacheBtn = document.getElementById('clearViewCacheBtn');
    const saveViewSettingsBtn = document.getElementById('saveViewSettingsBtn');
    const resetViewSettingsBtn = document.getElementById('resetViewSettingsBtn');

    // Position indicator controls
    const indicatorHeight = document.getElementById('indicatorHeight');
    const indicatorHeightValue = document.getElementById('indicatorHeightValue');
    const indicatorColor = document.getElementById('indicatorColor');
    const resetIndicatorColor = document.getElementById('resetIndicatorColor');
    const indicatorOpacity = document.getElementById('indicatorOpacity');
    const indicatorOpacityValue = document.getElementById('indicatorOpacityValue');
    const indicatorBorderWidth = document.getElementById('indicatorBorderWidth');
    const indicatorBorderWidthValue = document.getElementById('indicatorBorderWidthValue');

    // Chromosome track controls
    const trackBackgroundColor = document.getElementById('trackBackgroundColor');
    const resetTrackBackgroundColor = document.getElementById('resetTrackBackgroundColor');
    const trackBorderColor = document.getElementById('trackBorderColor');
    const resetTrackBorderColor = document.getElementById('resetTrackBorderColor');
    const trackBorderRadius = document.getElementById('trackBorderRadius');
    const trackBorderRadiusValue = document.getElementById('trackBorderRadiusValue');
    const enableChromosomeColors = document.getElementById('enableChromosomeColors');
    const enableAnimations = document.getElementById('viewHoverAnimations');

    // Modal close functionality
    const closeButtons = modal.querySelectorAll('.modal-close');
    closeButtons.forEach(btn => {
      btn.addEventListener('click', () => {
        this.closeViewSettingsModal();
      });
    });

    // Section navigation
    modal.querySelectorAll('.view-settings-nav-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        this.showViewSettingsPane(btn.dataset.pane);
      });
    });

    // Escape closes the modal while it is on screen
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && modal.style.display === 'flex') {
        this.closeViewSettingsModal();
      }
    });

    // Reset position button functionality
    const resetPositionBtn = modal.querySelector('.reset-position-btn');
    if (resetPositionBtn) {
      resetPositionBtn.addEventListener('click', () => {
        if (this.modalDragManager) {
          this.modalDragManager.resetPosition('#viewSettingsModal');
        }
        if (this.resizableModalManager) {
          this.resizableModalManager.resetSize('#viewSettingsModal');
        }
      });
    }

    // Cache enabled toggle
    viewCacheEnabled.addEventListener('change', () => {
      const isEnabled = viewCacheEnabled.checked;
      this.toggleCacheSettingsVisibility(isEnabled);
    });

    // Clear cache button
    clearCacheBtn.addEventListener('click', () => {
      this.clearAllCache();
      this.updateCacheStatsDisplay();
    });

    // Position indicator settings event listeners
    indicatorHeight.addEventListener('input', () => {
      indicatorHeightValue.textContent = `${indicatorHeight.value}px`;
      this.updatePreview();
    });

    indicatorColor.addEventListener('change', () => {
      this.updatePreview();
    });

    resetIndicatorColor.addEventListener('click', () => {
      indicatorColor.value = '#1a73e8';
      this.updatePreview();
    });

    indicatorOpacity.addEventListener('input', () => {
      indicatorOpacityValue.textContent = indicatorOpacity.value;
      this.updatePreview();
    });

    indicatorBorderWidth.addEventListener('input', () => {
      indicatorBorderWidthValue.textContent = `${indicatorBorderWidth.value}px`;
      this.updatePreview();
    });

    // Chromosome track settings event listeners
    trackBackgroundColor.addEventListener('change', () => {
      this.updatePreview();
    });

    resetTrackBackgroundColor.addEventListener('click', () => {
      trackBackgroundColor.value = '#e0e0e0';
      this.updatePreview();
    });

    trackBorderColor.addEventListener('change', () => {
      this.updatePreview();
    });

    resetTrackBorderColor.addEventListener('click', () => {
      trackBorderColor.value = '#cccccc';
      this.updatePreview();
    });

    trackBorderRadius.addEventListener('input', () => {
      trackBorderRadiusValue.textContent = `${trackBorderRadius.value}px`;
      this.updatePreview();
    });

    enableChromosomeColors.addEventListener('change', () => {
      this.updatePreview();
    });

    enableAnimations.addEventListener('change', () => {
      this.updatePreview();
    });

    // Save settings button
    saveViewSettingsBtn.addEventListener('click', () => {
      this.saveViewSettings();
    });

    // Reset settings button
    resetViewSettingsBtn.addEventListener('click', () => {
      this.resetViewSettings();
    });

    // Close modal only on close button click, not background
    modal.addEventListener('click', e => {
      if (e.target.classList.contains('modal-close')) {
        this.closeViewSettingsModal();
      }
    });
  }

  /**
   * Open view settings modal
   */
  openViewSettingsModal() {
    const modal = document.getElementById('viewSettingsModal');

    // Make modal draggable and resizable
    if (this.modalDragManager) {
      this.modalDragManager.makeDraggable('#viewSettingsModal');
    }
    if (this.resizableModalManager) {
      this.resizableModalManager.makeResizable('#viewSettingsModal');
    }

    // Cache settings
    const viewCacheEnabled = document.getElementById('viewCacheEnabled');
    const maxCacheSize = document.getElementById('maxCacheSize');
    const cacheTimeout = document.getElementById('cacheTimeout');

    // Position indicator settings
    const indicatorHeight = document.getElementById('indicatorHeight');
    const indicatorHeightValue = document.getElementById('indicatorHeightValue');
    const indicatorColor = document.getElementById('indicatorColor');
    const indicatorOpacity = document.getElementById('indicatorOpacity');
    const indicatorOpacityValue = document.getElementById('indicatorOpacityValue');
    const indicatorBorderWidth = document.getElementById('indicatorBorderWidth');
    const indicatorBorderWidthValue = document.getElementById('indicatorBorderWidthValue');

    // Chromosome track settings
    const trackBackgroundColor = document.getElementById('trackBackgroundColor');
    const trackBorderColor = document.getElementById('trackBorderColor');
    const trackBorderRadius = document.getElementById('trackBorderRadius');
    const trackBorderRadiusValue = document.getElementById('trackBorderRadiusValue');
    const enableChromosomeColors = document.getElementById('enableChromosomeColors');
    const enableAnimations = document.getElementById('viewHoverAnimations');

    // Populate cache settings
    viewCacheEnabled.checked = this.cacheSettings.enabled;
    maxCacheSize.value = this.cacheSettings.maxCacheSize;
    cacheTimeout.value = Math.round(this.cacheSettings.cacheTimeout / (60 * 1000)); // Convert to minutes

    // Populate position indicator settings
    indicatorHeight.value = this.positionIndicatorSettings.height;
    indicatorHeightValue.textContent = `${this.positionIndicatorSettings.height}px`;
    indicatorColor.value = this.positionIndicatorSettings.defaultColor;
    indicatorOpacity.value = this.positionIndicatorSettings.opacity;
    indicatorOpacityValue.textContent = this.positionIndicatorSettings.opacity;
    indicatorBorderWidth.value = this.positionIndicatorSettings.borderWidth;
    indicatorBorderWidthValue.textContent = `${this.positionIndicatorSettings.borderWidth}px`;

    // Populate chromosome track settings
    trackBackgroundColor.value = this.positionIndicatorSettings.trackBackgroundColor;
    trackBorderColor.value = this.positionIndicatorSettings.trackBorderColor;
    trackBorderRadius.value = this.positionIndicatorSettings.trackBorderRadius;
    trackBorderRadiusValue.textContent = `${this.positionIndicatorSettings.trackBorderRadius}px`;
    enableChromosomeColors.checked = this.positionIndicatorSettings.enableChromosomeColors;
    enableAnimations.checked = this.positionIndicatorSettings.enableAnimations;

    // Update visibility
    this.toggleCacheSettingsVisibility(this.cacheSettings.enabled);

    // Update cache stats
    this.updateCacheStatsDisplay();

    // Update preview
    this.updatePreview();

    // Show the section that was open last, defaulting to the cache section
    this.showViewSettingsPane(this.activeViewSettingsPane || 'cache');

    // Show modal
    modal.style.display = 'flex';

    // Keep the cache figures live while the modal stays open
    this.startCacheStatsPolling();
  }

  /**
   * Show one settings section and hide the others
   */
  showViewSettingsPane(paneName) {
    const modal = document.getElementById('viewSettingsModal');
    if (!modal || !paneName) return;

    this.activeViewSettingsPane = paneName;

    modal.querySelectorAll('.view-settings-nav-btn').forEach(btn => {
      const isActive = btn.dataset.pane === paneName;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
    });

    modal.querySelectorAll('.view-settings-pane').forEach(pane => {
      pane.classList.toggle('active', pane.dataset.pane === paneName);
    });

    // The docked preview only illustrates the appearance sections
    const preview = document.getElementById('viewSettingsPreview');
    if (preview) {
      preview.hidden = paneName === 'cache';
    }

    // Scroll back to the top so a section never opens mid-way down
    const body = modal.querySelector('.modal-body');
    if (body) body.scrollTop = 0;
  }

  /**
   * Refresh the cache figures periodically while the modal is open
   */
  startCacheStatsPolling() {
    this.stopCacheStatsPolling();
    this.cacheStatsInterval = setInterval(() => {
      this.updateCacheStatsDisplay();
    }, 2000);
  }

  stopCacheStatsPolling() {
    if (this.cacheStatsInterval) {
      clearInterval(this.cacheStatsInterval);
      this.cacheStatsInterval = null;
    }
  }

  /**
   * Close view settings modal
   */
  closeViewSettingsModal() {
    const modal = document.getElementById('viewSettingsModal');
    modal.style.display = 'none';
    this.stopCacheStatsPolling();
  }

  /**
   * Toggle visibility of cache settings based on enabled state
   */
  toggleCacheSettingsVisibility(isEnabled) {
    const cacheSettingsGroup = document.getElementById('cacheSettingsGroup');
    const cacheTimeoutGroup = document.getElementById('cacheTimeoutGroup');

    [cacheSettingsGroup, cacheTimeoutGroup].forEach(group => {
      if (!group) return;
      group.classList.toggle('disabled', !isEnabled);
      // Dimming alone still leaves the inputs reachable by keyboard
      group.querySelectorAll('input').forEach(input => {
        input.disabled = !isEnabled;
      });
    });
  }

  /**
   * Update cache statistics display
   */
  updateCacheStatsDisplay() {
    const stats = this.getCacheStats();
    const cachedViewsCount = document.getElementById('cachedViewsCount');
    const cacheSizeInfo = document.getElementById('cacheSizeInfo');
    const cacheOldestEntry = document.getElementById('cacheOldestEntry');

    if (cachedViewsCount) cachedViewsCount.textContent = stats.enabled ? stats.size : 'Off';
    if (cacheSizeInfo) cacheSizeInfo.textContent = `${stats.size}/${stats.maxSize}`;

    if (cacheOldestEntry) {
      const oldestAge = stats.entries.reduce((max, entry) => Math.max(max, entry.age), 0);
      cacheOldestEntry.textContent = stats.entries.length ? this.formatCacheAge(oldestAge) : '—';
    }
  }

  /**
   * Format a cache entry age (ms) as a short human readable string
   */
  formatCacheAge(ageMs) {
    const seconds = Math.max(0, Math.round(ageMs / 1000));
    if (seconds < 60) return `${seconds}s ago`;

    const minutes = Math.round(seconds / 60);
    if (minutes < 60) return `${minutes}m ago`;

    return `${Math.round(minutes / 60)}h ago`;
  }

  /**
   * Update live preview of position indicator settings
   */
  updatePreview() {
    const previewTrack = document.getElementById('previewTrack');
    const previewIndicator = document.getElementById('previewIndicator');
    const previewVisualization = document.getElementById('previewVisualization');

    if (!previewTrack || !previewIndicator || !previewVisualization) return;

    // Get current setting values
    const height = document.getElementById('indicatorHeight').value;
    const color = document.getElementById('indicatorColor').value;
    const opacity = document.getElementById('indicatorOpacity').value;
    const borderWidth = document.getElementById('indicatorBorderWidth').value;
    const trackBgColor = document.getElementById('trackBackgroundColor').value;
    const trackBorderColor = document.getElementById('trackBorderColor').value;
    const trackRadius = document.getElementById('trackBorderRadius').value;
    const enableChromosomeColors = document.getElementById('enableChromosomeColors').checked;
    const enableAnimations = document.getElementById('viewHoverAnimations').checked;

    // Update preview visualization height
    previewVisualization.style.height = `${height}px`;

    // Update chromosome track styling
    const finalTrackBgColor = enableChromosomeColors ? color + '22' : trackBgColor;
    const finalTrackBorderColor = enableChromosomeColors ? color : trackBorderColor;

    previewTrack.style.background = `linear-gradient(to right, ${finalTrackBgColor}, ${finalTrackBgColor}88)`;
    previewTrack.style.borderColor = finalTrackBorderColor;
    previewTrack.style.borderRadius = `${trackRadius}px`;

    // Update position indicator styling
    previewIndicator.style.backgroundColor = color;
    previewIndicator.style.borderColor = color;
    previewIndicator.style.borderWidth = `${borderWidth}px`;
    previewIndicator.style.opacity = opacity;
    previewIndicator.style.borderRadius = `${Math.min(trackRadius, 2)}px`;

    // Add/remove animation class
    if (enableAnimations) {
      previewIndicator.style.animation = 'position-pulse 2s ease-in-out infinite';
    } else {
      previewIndicator.style.animation = 'none';
    }
  }

  /**
   * Save view settings
   */
  saveViewSettings() {
    const viewCacheEnabled = document.getElementById('viewCacheEnabled');
    const maxCacheSize = document.getElementById('maxCacheSize');
    const cacheTimeout = document.getElementById('cacheTimeout');

    // Position indicator settings
    const indicatorHeight = document.getElementById('indicatorHeight');
    const indicatorColor = document.getElementById('indicatorColor');
    const indicatorOpacity = document.getElementById('indicatorOpacity');
    const indicatorBorderWidth = document.getElementById('indicatorBorderWidth');

    // Chromosome track settings
    const trackBackgroundColor = document.getElementById('trackBackgroundColor');
    const trackBorderColor = document.getElementById('trackBorderColor');
    const trackBorderRadius = document.getElementById('trackBorderRadius');
    const enableChromosomeColors = document.getElementById('enableChromosomeColors');
    const enableAnimations = document.getElementById('viewHoverAnimations');

    // The inputs carry min/max attributes, so clamp rather than rejecting the
    // whole save with a blocking alert
    const newCacheSettings = {
      enabled: viewCacheEnabled.checked,
      maxCacheSize: this.clampSetting(parseInt(maxCacheSize.value, 10), 1, 20, 10),
      cacheTimeout: this.clampSetting(parseInt(cacheTimeout.value, 10), 1, 120, 30) * 60 * 1000,
    };

    const newPositionIndicatorSettings = {
      height: this.clampSetting(parseInt(indicatorHeight.value, 10), 2, 8, 4),
      defaultColor: indicatorColor.value,
      opacity: this.clampSetting(parseFloat(indicatorOpacity.value), 0.3, 1.0, 0.8),
      borderWidth: this.clampSetting(parseInt(indicatorBorderWidth.value, 10), 0, 4, 2),
      trackBackgroundColor: trackBackgroundColor.value,
      trackBorderColor: trackBorderColor.value,
      trackBorderRadius: this.clampSetting(parseInt(trackBorderRadius.value, 10), 0, 6, 2),
      enableChromosomeColors: enableChromosomeColors.checked,
      enableAnimations: enableAnimations.checked,
    };

    // Update settings
    this.updateCacheSettings(newCacheSettings);
    this.updatePositionIndicatorSettings(newPositionIndicatorSettings);

    // Apply new settings to all existing views
    this.applyPositionIndicatorSettings();

    // Close modal
    this.closeViewSettingsModal();

    this.genomeBrowser?.showNotification?.('View settings saved', 'success');
    console.log('View settings saved successfully');
  }

  /**
   * Clamp a settings value into its supported range, falling back to the
   * default when the field could not be parsed
   */
  clampSetting(value, min, max, fallback) {
    if (!Number.isFinite(value)) return fallback;
    return Math.min(max, Math.max(min, value));
  }

  /**
   * Default values for everything the view settings modal edits
   */
  getDefaultViewSettings() {
    return {
      cacheSettings: {
        enabled: false,
        maxCacheSize: 10,
        cacheTimeout: 30 * 60 * 1000,
      },
      positionIndicatorSettings: {
        height: 4,
        defaultColor: '#1a73e8',
        opacity: 0.8,
        borderWidth: 2,
        trackBackgroundColor: '#e0e0e0',
        trackBorderColor: '#cccccc',
        trackBorderRadius: 2,
        enableChromosomeColors: true,
        enableAnimations: true,
      },
    };
  }

  /**
   * Reset view settings to defaults
   */
  resetViewSettings() {
    if (confirm('Are you sure you want to reset all view settings to their default values?')) {
      const defaults = this.getDefaultViewSettings();

      this.updateCacheSettings(defaults.cacheSettings);
      this.updatePositionIndicatorSettings(defaults.positionIndicatorSettings);
      this.applyPositionIndicatorSettings();

      // Re-populate the modal with default values
      this.openViewSettingsModal();

      this.genomeBrowser?.showNotification?.('View settings reset to defaults', 'success');
      console.log('View settings reset to defaults');
    }
  }

  /**
   * Get chromosome color based on chromosome name
   */
  getChromosomeColor(chromosome) {
    // Define color scheme for different chromosomes
    const colorMap = {
      // Common bacterial chromosome names
      chromosome: '#3498db', // Blue
      chr: '#3498db', // Blue
      chr1: '#e74c3c', // Red
      chr2: '#2ecc71', // Green
      chr3: '#f39c12', // Orange
      chr4: '#9b59b6', // Purple
      chr5: '#1abc9c', // Turquoise
      chr6: '#34495e', // Dark blue-gray
      chr7: '#e67e22', // Carrot
      chr8: '#8e44ad', // Wisteria
      chr9: '#16a085', // Green sea
      chr10: '#2c3e50', // Midnight blue
      chr11: '#f1c40f', // Sun flower
      chr12: '#27ae60', // Nephritis
      chr13: '#e74c3c', // Alizarin
      chr14: '#8e44ad', // Amethyst
      chr15: '#f39c12', // Orange
      chr16: '#d35400', // Pumpkin
      chr17: '#7f8c8d', // Asbestos
      chr18: '#2980b9', // Belize hole
      chr19: '#c0392b', // Pomegranate
      chr20: '#17a2b8', // Cyan
      chr21: '#dc3545', // Danger red
      chr22: '#6f42c1', // Indigo
      chrX: '#fd7e14', // Orange
      chrY: '#6610f2', // Purple
      chrM: '#20c997', // Teal
      chrMT: '#20c997', // Teal
      // Plasmids
      plasmid: '#ffc107', // Yellow
      plas: '#ffc107', // Yellow
      p1: '#ffc107', // Yellow
      p2: '#fd7e14', // Orange
      p3: '#dc3545', // Red
    };

    // Convert to lowercase for matching
    const chrLower = chromosome.toLowerCase();

    // Try direct match first
    if (colorMap[chrLower]) {
      return colorMap[chrLower];
    }

    // Try pattern matching
    for (const [pattern, color] of Object.entries(colorMap)) {
      if (chrLower.includes(pattern)) {
        return color;
      }
    }

    // Generate consistent color based on chromosome name hash
    let hash = 0;
    for (let i = 0; i < chromosome.length; i++) {
      const char = chromosome.charCodeAt(i);
      hash = (hash << 5) - hash + char;
      hash = hash & hash; // Convert to 32bit integer
    }

    // Use hash to select from a palette of colors
    const palette = [
      '#e74c3c',
      '#3498db',
      '#2ecc71',
      '#f39c12',
      '#9b59b6',
      '#1abc9c',
      '#34495e',
      '#e67e22',
      '#8e44ad',
      '#16a085',
      '#2c3e50',
      '#f1c40f',
      '#27ae60',
      '#c0392b',
      '#2980b9',
    ];

    return palette[Math.abs(hash) % palette.length];
  }

  /**
   * Initialize view position visualization with default visible styling
   */
  initializeViewPositionVisualization(viewElement) {
    const chromosomeTrack = viewElement.querySelector('.chromosome-track');
    const positionIndicator = viewElement.querySelector('.position-indicator');

    if (!chromosomeTrack || !positionIndicator) return;

    try {
      // Use settings-based default color
      const defaultColor = this.positionIndicatorSettings.defaultColor;

      // Initialize chromosome track with settings-based styling
      chromosomeTrack.style.background = `linear-gradient(to right, ${this.positionIndicatorSettings.trackBackgroundColor}, ${this.positionIndicatorSettings.trackBackgroundColor}88)`;
      chromosomeTrack.style.borderColor = this.positionIndicatorSettings.trackBorderColor;
      chromosomeTrack.style.borderRadius = `${this.positionIndicatorSettings.trackBorderRadius}px`;
      chromosomeTrack.style.display = 'block';
      chromosomeTrack.style.visibility = 'visible';

      // Initialize position indicator with settings-based styling
      positionIndicator.style.left = '10%';
      positionIndicator.style.width = '15%';
      positionIndicator.style.backgroundColor = defaultColor;
      positionIndicator.style.border = `${this.positionIndicatorSettings.borderWidth}px solid ${defaultColor}`;
      positionIndicator.style.boxShadow = `0 0 6px ${defaultColor}88, inset 0 0 3px rgba(255, 255, 255, 0.4)`;
      positionIndicator.style.minWidth = '4px';
      positionIndicator.style.zIndex = '10';
      positionIndicator.style.display = 'block';
      positionIndicator.style.visibility = 'visible';
      positionIndicator.style.opacity = this.positionIndicatorSettings.opacity;

      // Set the visualization height
      const viewVisualization = viewElement.querySelector('.view-position-visualization');
      if (viewVisualization) {
        viewVisualization.style.height = `${this.positionIndicatorSettings.height}px`;
      }

      // Set default tooltip
      chromosomeTrack.title = 'Position indicator will update when genome data is loaded';

      console.log(`Initialized position visualization for view with settings-based styling`);
    } catch (error) {
      console.error('Error initializing view position visualization:', error);
    }
  }

  /**
   * Update view position visualization
   */
  updateViewPositionVisualization(viewId, chromosome, start, end) {
    const viewElement = this.views.get(viewId);
    if (!viewElement) return;

    const chromosomeTrack = viewElement.querySelector('.chromosome-track');
    const positionIndicator = viewElement.querySelector('.position-indicator');

    if (!chromosomeTrack || !positionIndicator) return;

    try {
      // Get chromosome length
      const sequence = this.genomeBrowser.currentSequence;
      if (!sequence || !sequence[chromosome]) {
        console.warn(`No sequence data for chromosome ${chromosome}`);
        return;
      }

      const chromosomeLength = sequence[chromosome].length;

      // Calculate position percentage
      const startPercent = (start / chromosomeLength) * 100;
      const endPercent = (end / chromosomeLength) * 100;
      const widthPercent = endPercent - startPercent;

      // Get chromosome color (or use default)
      const chromosomeColor = this.positionIndicatorSettings.enableChromosomeColors
        ? this.getChromosomeColor(chromosome)
        : this.positionIndicatorSettings.defaultColor;

      // Update view element data attribute for CSS chromosome colors
      viewElement.setAttribute('data-chromosome', chromosome);

      // Update chromosome track background color
      const trackBgColor = this.positionIndicatorSettings.enableChromosomeColors
        ? `linear-gradient(to right, ${chromosomeColor}22, ${chromosomeColor}44)`
        : `linear-gradient(to right, ${this.positionIndicatorSettings.trackBackgroundColor}, ${this.positionIndicatorSettings.trackBackgroundColor}88)`;
      const trackBorderColor = this.positionIndicatorSettings.enableChromosomeColors
        ? chromosomeColor
        : this.positionIndicatorSettings.trackBorderColor;

      chromosomeTrack.style.background = trackBgColor;
      chromosomeTrack.style.borderColor = trackBorderColor;
      chromosomeTrack.style.borderRadius = `${this.positionIndicatorSettings.trackBorderRadius}px`;
      chromosomeTrack.style.display = 'block';
      chromosomeTrack.style.visibility = 'visible';

      // Update position indicator with settings-based styling
      positionIndicator.style.left = `${startPercent}%`;

      // Calculate width with better minimum visibility
      const calculatedWidth = Math.max(3, widthPercent); // Minimum 3% width for better visibility
      const displayWidth = calculatedWidth > 80 ? 80 : calculatedWidth; // Cap at 80% to avoid overwhelming
      positionIndicator.style.width = `${displayWidth}%`;

      // Apply settings-based styling
      positionIndicator.style.backgroundColor = chromosomeColor;
      positionIndicator.style.border = `${this.positionIndicatorSettings.borderWidth}px solid ${chromosomeColor}`;
      positionIndicator.style.boxShadow = `0 0 6px ${chromosomeColor}88, inset 0 0 3px rgba(255, 255, 255, 0.4)`;
      positionIndicator.style.minWidth = '4px'; // Absolute minimum width in pixels
      positionIndicator.style.zIndex = '10'; // Ensure it's above the track
      positionIndicator.style.display = 'block';
      positionIndicator.style.visibility = 'visible';
      positionIndicator.style.opacity = this.positionIndicatorSettings.opacity;

      // Ensure visualization height is consistent with settings
      const viewVisualization = viewElement.querySelector('.view-position-visualization');
      if (viewVisualization) {
        viewVisualization.style.height = `${this.positionIndicatorSettings.height}px`;
      }

      // Apply animation class based on settings
      if (this.positionIndicatorSettings.enableAnimations) {
        viewElement.classList.add('animations-enabled');
      } else {
        viewElement.classList.remove('animations-enabled');
      }

      // Update tooltip
      const range = end - start;
      const tooltipText = `${chromosome}: ${start.toLocaleString()}-${end.toLocaleString()} (${range.toLocaleString()} bp)`;
      chromosomeTrack.title = tooltipText;

      console.log(
        `Updated position visualization for view ${viewId}: ${chromosome} ${startPercent.toFixed(1)}%-${endPercent.toFixed(1)}% (width: ${displayWidth.toFixed(1)}%)`
      );
    } catch (error) {
      console.error('Error updating view position visualization:', error);
    }
  }

  /**
   * Save sidebar panel states to view state
   */
  saveSidebarPanelStates(viewState) {
    if (!viewState.sidebarPanels) {
      viewState.sidebarPanels = {
        geneDetailsSection: { visible: false, content: null },
        primerDetailsSection: { visible: false, content: null },
        readDetailsSection: { visible: false, content: null },
        variantDetailsSection: { visible: false, content: null },
        searchResultsSection: { visible: false, content: null },
        bookmarksSection: { visible: false, content: null },
      };
    }

    // Ensure all required panel properties exist
    const requiredPanels = [
      'geneDetailsSection',
      'primerDetailsSection',
      'readDetailsSection',
      'variantDetailsSection',
      'searchResultsSection',
      'bookmarksSection',
    ];
    requiredPanels.forEach(panelId => {
      if (!viewState.sidebarPanels[panelId]) {
        viewState.sidebarPanels[panelId] = { visible: false, content: null };
      }
    });

    // Save gene details panel state
    const genePanel = document.getElementById('geneDetailsSection');
    if (genePanel && viewState.sidebarPanels.geneDetailsSection) {
      const geneState = viewState.sidebarPanels.geneDetailsSection;
      geneState.visible = genePanel.style.display !== 'none';
      geneState.content = null;
      geneState.activeTab = geneState.visible ? genePanel.querySelector('.gene-tab-btn.active')?.dataset.tab : null;
    }

    // Save primer details panel state
    const primerPanel = document.getElementById('primerDetailsSection');
    if (primerPanel && viewState.sidebarPanels.primerDetailsSection) {
      viewState.sidebarPanels.primerDetailsSection.visible = primerPanel.style.display !== 'none';
      if (viewState.sidebarPanels.primerDetailsSection.visible) {
        viewState.sidebarPanels.primerDetailsSection.content = primerPanel.innerHTML;
        // The panel is re-rendered from the primer on restore: saved HTML has no
        // event listeners, so its buttons would be dead.
        viewState.sidebarPanels.primerDetailsSection.primer = this.genomeBrowser.selectedPrimer || null;
      } else {
        viewState.sidebarPanels.primerDetailsSection.primer = null;
      }
    }

    // Save read details panel state
    const readPanel = document.getElementById('readDetailsSection');
    if (readPanel && viewState.sidebarPanels.readDetailsSection) {
      viewState.sidebarPanels.readDetailsSection.visible = readPanel.style.display !== 'none';
      viewState.sidebarPanels.readDetailsSection.content = null;
    }

    // Save variant details panel state
    const variantPanel = document.getElementById('variantDetailsSection');
    if (variantPanel && viewState.sidebarPanels.variantDetailsSection) {
      const variantState = viewState.sidebarPanels.variantDetailsSection;
      variantState.visible = variantPanel.style.display !== 'none';
      const isReadMutation = Boolean(variantPanel.querySelector('.read-mutation-title'));
      variantState.readMutation = variantState.visible && isReadMutation ? this.genomeBrowser.selectedMutation : null;
      variantState.content = variantState.visible && !isReadMutation ? variantPanel.innerHTML : null;
    }

    // Save search results panel state
    const searchPanel = document.getElementById('searchResultsSection');
    if (searchPanel && viewState.sidebarPanels.searchResultsSection) {
      const searchState = viewState.sidebarPanels.searchResultsSection;
      searchState.visible = searchPanel.style.display !== 'none';
      searchState.content = null;
      const navigation = this.genomeBrowser.navigationManager;
      navigation?.saveSearchResultsScroll?.();
      searchState.selectedIndex = navigation?.currentSearchIndex ?? 0;
      searchState.chromosome = navigation?.searchResultsChromosome;
      searchState.scroll = navigation?.searchResultsScroll;
      searchState.inspectionPanel = searchState.visible ? navigation?.searchInspectionPanel : null;
      if (viewState.searchRevision === undefined && searchState.visible && navigation?.resultRevision) {
        viewState.searchRevision = navigation.resultRevision;
      }
    }

    // Save standing display/explore panel visibility (including operons).
    for (const panelId of GenomeViewManager.STANDING_SIDEBAR_SECTIONS) {
      if (document.getElementById(panelId)) {
        viewState.sidebarPanels[panelId] = {
          visible: this.isSidebarSectionShown
            ? this.isSidebarSectionShown(panelId)
            : document.getElementById(panelId).style.display !== 'none',
          content: null,
        };
      }
    }

    // Save collapsed section headers (e.g. collapsed Show Features / Plasmid Map sections)
    viewState.collapsedSidebarSections = this.getCollapsedSidebarSectionIds
      ? this.getCollapsedSidebarSectionIds()
      : GenomeViewManager.prototype.getCollapsedSidebarSectionIds.call(this);

    // Save bookmarks panel state
    const bookmarksPanel = document.getElementById('bookmarksSection');
    if (bookmarksPanel && viewState.sidebarPanels.bookmarksSection) {
      viewState.sidebarPanels.bookmarksSection.visible = bookmarksPanel.style.display !== 'none';
      viewState.sidebarPanels.bookmarksSection.content = null;
    }

    // Save which sidebar view (Display / Inspect / Explore / Info) the view was on
    const activeSidebarView = this.genomeBrowser?.uiManager?.getActiveSidebarView?.();
    if (activeSidebarView) {
      viewState.sidebarActiveView = activeSidebarView;
    }

    console.log(`Saved sidebar panel states for view: ${viewState.id}`);
  }

  /**
   * Restore sidebar panel states from view state
   */
  restoreSidebarPanelStates(viewState) {
    if (!viewState.sidebarPanels) {
      // Initialize with default state if not present
      viewState.sidebarPanels = {
        geneDetailsSection: { visible: false, content: null },
        primerDetailsSection: { visible: false, content: null },
        readDetailsSection: { visible: false, content: null },
        variantDetailsSection: { visible: false, content: null },
        searchResultsSection: { visible: false, content: null },
        bookmarksSection: { visible: false, content: null },
      };
    }

    // Ensure all required panel properties exist
    const requiredPanels = [
      'geneDetailsSection',
      'primerDetailsSection',
      'readDetailsSection',
      'variantDetailsSection',
      'searchResultsSection',
      'bookmarksSection',
    ];
    requiredPanels.forEach(panelId => {
      if (!viewState.sidebarPanels[panelId]) {
        viewState.sidebarPanels[panelId] = { visible: false, content: null };
      }
    });

    // Restore gene details panel
    const genePanel = document.getElementById('geneDetailsSection');
    if (genePanel && viewState.sidebarPanels.geneDetailsSection) {
      const { visible, activeTab } = viewState.sidebarPanels.geneDetailsSection;
      const selectedGene = visible ? viewState.selectedGene : null;
      if (selectedGene?.gene) {
        this.genomeBrowser.populateGeneDetails(selectedGene.gene, selectedGene.operonInfo);
        const previousTab = [...genePanel.querySelectorAll('.gene-tab-btn')].find(
          button => button.dataset.tab === activeTab
        );
        previousTab?.click();
        genePanel.style.display = 'block';
      } else {
        genePanel.style.display = 'none';
      }
    }

    // Restore primer details panel
    const primerPanel = document.getElementById('primerDetailsSection');
    if (primerPanel && viewState.sidebarPanels.primerDetailsSection) {
      const primerState = viewState.sidebarPanels.primerDetailsSection;
      const savedPrimer = primerState.visible ? primerState.primer : null;
      this.genomeBrowser.selectedPrimer = savedPrimer || null;
      if (savedPrimer && typeof this.genomeBrowser.populatePrimerDetails === 'function') {
        this.genomeBrowser.populatePrimerDetails(savedPrimer);
        primerPanel.style.display = 'block';
      } else {
        primerPanel.style.display = 'none';
      }
    }

    // Restore read details panel
    const readPanel = document.getElementById('readDetailsSection');
    if (readPanel && viewState.sidebarPanels.readDetailsSection) {
      const selectedRead = viewState.sidebarPanels.readDetailsSection.visible ? viewState.selectedRead : null;
      if (selectedRead?.read) {
        this.genomeBrowser.populateReadDetails(selectedRead.read, selectedRead.fileInfo);
        readPanel.style.display = 'block';
      } else {
        readPanel.style.display = 'none';
      }
    }

    // Restore variant details panel
    const variantPanel = document.getElementById('variantDetailsSection');
    if (variantPanel && viewState.sidebarPanels.variantDetailsSection) {
      const { visible, content, readMutation } = viewState.sidebarPanels.variantDetailsSection;
      this.genomeBrowser.selectedMutation = visible ? readMutation || null : null;
      if (visible && readMutation?.read && readMutation.mutation) {
        const header = variantPanel.querySelector('h3');
        if (header) {
          header.textContent = 'Read Mutation Details';
          header.classList.add('read-mutation-title');
        }
        this.genomeBrowser.populateReadMutationDetails(readMutation.read, readMutation.mutation);
        variantPanel.style.display = 'block';
      } else if (
        visible &&
        typeof content === 'string' &&
        content &&
        !content.includes('class="read-mutation-details"') &&
        window.SanitizeService
      ) {
        window.SanitizeService.safeSetInnerHTML(variantPanel, content);
        variantPanel.querySelector('.retry-analysis')?.addEventListener('click', () => location.reload());
        variantPanel.style.display = 'block';
      } else {
        variantPanel.style.display = 'none';
      }
    }

    // Restore search results panel
    const searchPanel = document.getElementById('searchResultsSection');
    if (searchPanel && viewState.sidebarPanels.searchResultsSection) {
      const navigation = this.genomeBrowser.navigationManager;
      const { visible, selectedIndex, chromosome, inspectionPanel } = viewState.sidebarPanels.searchResultsSection;
      const results = viewState.searchRevision === this.searchRevision() ? viewState.searchResults : [];
      this.showExpiredSearch(viewState);
      if (visible && results?.length && navigation) {
        navigation.searchResultsChromosome = chromosome || viewState.currentChromosome;
        navigation.renderSearchResultsList(results, viewState.searchQuery, selectedIndex);
        searchPanel.style.display = 'block';
        const inspected = document.getElementById(inspectionPanel);
        const canRestoreInspection =
          inspected && (inspectionPanel === 'searchMatchSection' || inspected.style.display !== 'none');
        navigation.setSearchResultInspection?.(canRestoreInspection ? inspectionPanel : null);
      } else {
        searchPanel.style.display = 'none';
        if (navigation) {
          navigation.searchResults = [];
          navigation.currentSearchIndex = 0;
          navigation.searchResultsChromosome = null;
          navigation.setSearchResultInspection?.(null);
        }
      }
    }

    // Restore bookmarks panel
    const bookmarksPanel = document.getElementById('bookmarksSection');
    if (bookmarksPanel && viewState.sidebarPanels.bookmarksSection) {
      if (viewState.sidebarPanels.bookmarksSection.visible) {
        bookmarksPanel.style.display = 'block';
        this.genomeBrowser?.bookmarkPanelUI?.refresh?.();
      } else {
        bookmarksPanel.style.display = 'none';
      }
    }

    // Restore standing display/explore panels (tracks, features, plasmid display/analysis, operons).
    // Older view states without an entry leave the panel as it is.
    for (const panelId of GenomeViewManager.STANDING_SIDEBAR_SECTIONS) {
      const panel = document.getElementById(panelId);
      const panelState = viewState.sidebarPanels[panelId];
      if (panel && panelState) {
        panel.style.display = panelState.visible ? 'block' : 'none';
      }
    }
    this.genomeBrowser?.trackRenderer?.renderOperonsPanel?.(
      Array.isArray(viewState.operonsInView) ? viewState.operonsInView : []
    );

    // Restore collapsed section header states for this view
    if (this.restoreCollapsedSidebarSections) {
      this.restoreCollapsedSidebarSections(viewState);
    } else {
      GenomeViewManager.prototype.restoreCollapsedSidebarSections.call(this, viewState);
    }

    // Restore the view's sidebar view. Views saved before views existed keep the current one.
    if (viewState.sidebarActiveView) {
      this.genomeBrowser?.uiManager?.setActiveSidebarView?.(viewState.sidebarActiveView, { persist: false });
    } else {
      this.genomeBrowser?.uiManager?.refreshSidebarViews?.();
    }

    // Update sidebar visibility based on panel states
    this.updateSidebarVisibilityForView(viewState);
    const navigation = this.genomeBrowser.navigationManager;
    if (navigation) {
      navigation.searchResultsScroll = viewState.sidebarPanels.searchResultsSection.scroll ?? null;
      if (this.genomeBrowser.uiManager?.getActiveSidebarView?.() === 'explore') {
        navigation.restoreSearchResultsScroll?.();
      }
    }

    console.log(`Restored sidebar panel states for view: ${viewState.id}`);
  }

  /**
   * Update sidebar visibility based on current view's panel states
   */
  updateSidebarVisibilityForView(viewState) {
    // Respect explicit per-view collapsed state when the user collapsed the sidebar in this view.
    if (viewState.sidebarVisible === false) return;
    if (!viewState.sidebarPanels) return;

    // Standing sections (Display panels and Operons) are open by default, not transient
    // details panels; counting them would force a manually collapsed sidebar open on every switch.
    const standingSections = new Set(GenomeViewManager.STANDING_SIDEBAR_SECTIONS);
    const uiManager = this.genomeBrowser.uiManager;
    const prefs = uiManager?.sidebarPrefs;
    const hasVisiblePanels = Object.entries(viewState.sidebarPanels).some(([panelId, panel]) => {
      if (standingSections.has(panelId) || !panel?.visible) return false;
      const element = document.getElementById(panelId);
      if (!element) return false;
      if (prefs?.sections?.includes(panelId)) return false;
      const parentView = uiManager?.getSidebarViewForPanel?.(panelId);
      if (parentView && prefs?.hidden?.includes(parentView)) return false;
      return true;
    });

    if (hasVisiblePanels) {
      // Show sidebar if any panels are visible
      this.genomeBrowser.uiManager.showSidebarIfHidden();
    } else {
      // Hide sidebar if no panels are visible
      this.genomeBrowser.uiManager.checkAndHideSidebarIfAllPanelsClosed();
    }
  }

  /**
   * Store the "Operons in View" entries on the active view
   */
  setCurrentViewOperonsInView(entries) {
    if (!this.activeViewId) return;
    const viewState = this.viewStates.get(this.activeViewId);
    if (!viewState) return;
    viewState.operonsInView = Array.isArray(entries) ? entries.map(entry => ({ ...entry })) : [];
  }

  getActiveViewOperonsInView() {
    const viewState = this.activeViewId ? this.viewStates.get(this.activeViewId) : null;
    return Array.isArray(viewState?.operonsInView) ? viewState.operonsInView.map(entry => ({ ...entry })) : [];
  }

  isSidebarSectionShown(panelId) {
    const panel = typeof document !== 'undefined' ? document.getElementById(panelId) : null;
    return Boolean(panel) && panel.style.display !== 'none';
  }

  /**
   * Update current view sidebar panel state when a panel is shown/hidden
   */
  updateCurrentViewSidebarPanel(panelId, visible, content = null) {
    if (!this.activeViewId) return;

    const viewState = this.viewStates.get(this.activeViewId);
    if (!viewState) return;

    if (!viewState.sidebarPanels) {
      viewState.sidebarPanels = {
        geneDetailsSection: { visible: false, content: null },
        primerDetailsSection: { visible: false, content: null },
        readDetailsSection: { visible: false, content: null },
        variantDetailsSection: { visible: false, content: null },
        searchResultsSection: { visible: false, content: null },
        bookmarksSection: { visible: false, content: null },
      };
    }

    // Ensure the specific panel exists before trying to update it
    if (!viewState.sidebarPanels[panelId]) {
      viewState.sidebarPanels[panelId] = { visible: false, content: null };
    }

    viewState.sidebarPanels[panelId].visible = visible;
    if (visible && content) {
      viewState.sidebarPanels[panelId].content = content;
    }

    console.log(`Updated sidebar panel ${panelId} for view ${this.activeViewId}: visible=${visible}`);
  }

  /**
   * Update all view position visualizations
   */
  updateAllViewVisualizations() {
    this.viewStates.forEach((viewState, viewId) => {
      if (viewState.currentChromosome && viewState.currentPosition) {
        this.updateViewPositionVisualization(
          viewId,
          viewState.currentChromosome,
          viewState.currentPosition.start + 1,
          viewState.currentPosition.end
        );
      }
    });
  }

  /**
   * Force visibility of all position indicators (for debugging and fixing display issues)
   */
  forcePositionIndicatorVisibility() {
    this.views.forEach((viewElement, viewId) => {
      const positionIndicator = viewElement.querySelector('.position-indicator');
      if (positionIndicator) {
        positionIndicator.style.display = 'block';
        positionIndicator.style.visibility = 'visible';
        positionIndicator.style.opacity = '1';

        // Apply some default visible styling if not already set
        if (!positionIndicator.style.backgroundColor) {
          positionIndicator.style.backgroundColor = '#1a73e8';
          positionIndicator.style.border = '2px solid #1a73e8';
          positionIndicator.style.boxShadow = '0 0 6px rgba(26, 115, 232, 0.8)';
          positionIndicator.style.minWidth = '4px';
          positionIndicator.style.left = '10%';
          positionIndicator.style.width = '15%';
        }

        console.log(`Forced visibility for position indicator in view ${viewId}`);
      }
    });
  }

  /**
   * Cleanup resources
   */
  dispose() {
    // Clean up all view states and cache
    this.viewStates.clear();
    this.views.clear();
    this.clearAllCache();
    this.stopCacheStatsPolling();

    // Remove event listeners
    document.removeEventListener('keydown', this.handleKeydown);

    console.log('GenomeViewManager disposed');
  }
}

// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
  module.exports = GenomeViewManager;
}

// Global debugging function for position indicators
window.debugPositionIndicators = function () {
  console.log('=== Position Indicators Debug ===');

  const views = document.querySelectorAll('.genome-view');
  views.forEach((view, index) => {
    const viewId = view.dataset.viewId;
    const positionIndicator = view.querySelector('.position-indicator');
    const chromosomeTrack = view.querySelector('.chromosome-track');

    console.log(`View ${index + 1} (${viewId}):`);
    console.log('  View element:', view);
    console.log('  Position indicator:', positionIndicator);
    console.log('  Chromosome track:', chromosomeTrack);

    if (positionIndicator) {
      const styles = window.getComputedStyle(positionIndicator);
      console.log('  Position indicator styles:');
      console.log('    display:', styles.display);
      console.log('    visibility:', styles.visibility);
      console.log('    opacity:', styles.opacity);
      console.log('    width:', styles.width);
      console.log('    height:', styles.height);
      console.log('    left:', styles.left);
      console.log('    background-color:', styles.backgroundColor);
      console.log('    border:', styles.border);
      console.log('    box-shadow:', styles.boxShadow);
      console.log('    z-index:', styles.zIndex);

      // Force visibility for debugging
      positionIndicator.style.display = 'block';
      positionIndicator.style.visibility = 'visible';
      positionIndicator.style.opacity = '1';
      positionIndicator.style.backgroundColor = '#ff0000'; // Red for debugging
      positionIndicator.style.border = '2px solid #ff0000';
      positionIndicator.style.width = '20%';
      positionIndicator.style.left = '10%';
      positionIndicator.style.minWidth = '10px';
      positionIndicator.style.zIndex = '999';

      console.log('  → Forced red visibility for debugging');
    } else {
      console.log('  → No position indicator found!');
    }
  });

  console.log('=== End Debug ===');

  // Also check for CSS conflicts
  const allStyles = document.querySelectorAll('style, link[rel="stylesheet"]');
  console.log('CSS sources:', allStyles.length);
  allStyles.forEach((style, index) => {
    if (style.tagName === 'STYLE') {
      const content = style.textContent || style.innerText;
      if (content.includes('position-indicator')) {
        console.log(`Style ${index}: Contains position-indicator rules`);
      }
    } else if (style.tagName === 'LINK') {
      console.log(`Style ${index}: External stylesheet ${style.href}`);
    }
  });
};

// Add to global scope for easy access
window.forcePositionIndicatorVisibility = function () {
  if (window.genomeBrowser && window.genomeBrowser.viewManager) {
    window.genomeBrowser.viewManager.forcePositionIndicatorVisibility();
  } else {
    console.warn('GenomeViewManager not available');
  }
};

/* global ipcRenderer */
/**
 * TabManager - Chrome-style tab management for multi-genome analysis
 * Provides tab creation, switching, closing, and state isolation
 */
class TabManager {
  constructor(genomeBrowser) {
    this.genomeBrowser = genomeBrowser;
    this.tabs = new Map(); // Store tab instances
    this.activeTabId = null;
    this.nextTabId = 1;

    // Initialize UI elements
    this.tabContainer = document.getElementById('tabContainer');
    this.newTabButton = document.getElementById('newTabButton');
    this.tabSettingsButton = document.getElementById('tabSettingsButton');
    this.toggleBannerButton = document.getElementById('toggleBannerButton');
    this.headerElement = document.querySelector('header.header');
    this.bannerCollapsed = localStorage.getItem('bannerCollapsed') === 'true';

    // Check if required elements exist
    if (!this.tabContainer) {
      console.error('TabManager: Required DOM element "tabContainer" not found');
    }
    if (!this.newTabButton) {
      console.error('TabManager: Required DOM element "newTabButton" not found');
    }
    if (!this.tabSettingsButton) {
      console.error('TabManager: Required DOM element "tabSettingsButton" not found');
    }
    if (!this.toggleBannerButton) {
      console.warn(
        'TabManager: Optional DOM element "toggleBannerButton" not found. Banner toggle functionality disabled.'
      );
    }
    if (!this.headerElement) {
      console.warn('TabManager: Optional DOM element "header.header" not found. Banner toggle functionality disabled.');
    }

    // Tab state isolation
    this.tabStates = new Map(); // Store individual tab states

    // Tab rendering cache system
    this.tabCache = new Map(); // Store cached DOM content for each tab
    this.cacheSettings = {
      enabled: false, // Default to disabled
      maxCacheSize: 10, // Maximum number of cached tabs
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
    this.initializeTabSettings();
    this.initializeModalManagers();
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
   * Deep copy trackSettings to ensure proper tab state isolation.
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
   * Initialize event listeners for tab management
   */
  initializeEventListeners() {
    // New tab button
    this.newTabButton.addEventListener('click', () => {
      this.createNewTab();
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
            this.createNewTab();
            break;
          case 'w':
            if (this.tabs.size > 1) {
              e.preventDefault();
              this.closeTab(this.activeTabId);
            }
            break;
          case 'Tab':
            e.preventDefault();
            this.switchToNextTab(e.shiftKey);
            break;
        }
      }

      // Number keys for direct tab switching
      if ((e.ctrlKey || e.metaKey) && e.key >= '1' && e.key <= '9') {
        e.preventDefault();
        const tabIndex = parseInt(e.key) - 1;
        const tabIds = Array.from(this.tabs.keys());
        if (tabIds[tabIndex]) {
          this.switchToTab(tabIds[tabIndex]);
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
      console.warn('ConfigManager not available, tab persistence disabled');
      return;
    }

    try {
      // Wait for ConfigManager to be ready
      await this.configManager.waitForInitialization();

      // Check if persistence is enabled
      const tabSettings = await this.configManager.getTabSettings();
      this.isPersistenceEnabled = tabSettings.persistTabStates !== false;

      // Restore the values edited in the Tab Behavior Settings modal
      this.applyStoredTabSettings(tabSettings);

      if (this.isPersistenceEnabled) {
        console.log('Tab persistence enabled');

        // Try to restore tabs from last session
        if (tabSettings.restoreTabsOnStartup) {
          await this.restoreSessionTabs();
        } else {
          this.createInitialTab();
        }
      } else {
        console.log('Tab persistence disabled');
        this.createInitialTab();
      }
    } catch (error) {
      console.error('Failed to initialize tab persistence:', error);
      this.createInitialTab();
    }
  }

  /**
   * Apply cache and position indicator settings persisted by a previous session
   */
  applyStoredTabSettings(tabSettings) {
    if (!tabSettings) return;

    if (tabSettings.cacheSettings) {
      this.cacheSettings = { ...this.cacheSettings, ...tabSettings.cacheSettings };
    }

    if (tabSettings.positionIndicatorSettings) {
      this.positionIndicatorSettings = {
        ...this.positionIndicatorSettings,
        ...tabSettings.positionIndicatorSettings,
      };
    }
  }

  /**
   * Restore tabs from last session
   */
  async restoreSessionTabs() {
    try {
      const lastSessionTabs = await this.configManager.getLastSessionTabs();
      const tabStates = await this.configManager.getTabStates();

      if (lastSessionTabs.length > 0) {
        let restoredCount = 0;

        for (const tabId of lastSessionTabs) {
          const savedState = tabStates[tabId];
          if (savedState) {
            await this.restoreTabFromState(tabId, savedState);
            restoredCount++;
          }
        }

        if (restoredCount > 0) {
          // Restore active tab
          const activeTabId = await this.configManager.getActiveTab();
          if (activeTabId && this.tabs.has(activeTabId)) {
            this.switchToTab(activeTabId);
          } else {
            // Switch to first tab if active tab not found
            const firstTab = Array.from(this.tabs.keys())[0];
            if (firstTab) {
              this.switchToTab(firstTab);
            }
          }

          console.log(`Restored ${restoredCount} tabs from last session`);
          return;
        }
      }

      // If no tabs were restored, create initial tab
      this.createInitialTab();
    } catch (error) {
      console.error('Error restoring session tabs:', error);
      this.createInitialTab();
    }
  }

  /**
   * Restore a specific tab from saved state
   */
  async restoreTabFromState(tabId, savedState) {
    try {
      // Create tab element without navigating to it
      const tabElement = this.createTabElement(tabId, savedState.title || 'Restored Tab');
      this.tabs.set(tabId, tabElement);
      this.refreshTabIndexBadges();

      // Store the saved state
      this.tabStates.set(tabId, savedState);

      // Update nextTabId to avoid conflicts
      const tabNumber = parseInt(tabId.replace('tab-', ''));
      if (tabNumber >= this.nextTabId) {
        this.nextTabId = tabNumber + 1;
      }

      console.log(`Tab ${tabId} restored: ${savedState.title}`);
    } catch (error) {
      console.error(`Error restoring tab ${tabId}:`, error);
    }
  }

  /**
   * Create initial tab on startup
   */
  createInitialTab() {
    // Check if tab container exists before creating tab
    if (!this.tabContainer) {
      console.error('TabManager: tabContainer element not found. Tab functionality will be disabled.');
      return;
    }
    this.createNewTab('Welcome');
  }

  /**
   * Create a new tab for the same genome at current or specified position
   */
  createNewTab(title = null, specificPosition = null) {
    // Check if tab container exists
    if (!this.tabContainer) {
      console.error('TabManager: Cannot create tab - tabContainer element not found');
      return null;
    }

    const tabId = `tab-${this.nextTabId++}`;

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

    // Create tab element
    const tabElement = this.createTabElement(tabId, title);
    this.tabContainer.appendChild(tabElement);

    // Create tab state inheriting current genome data
    const tabState = this.createTabState(tabId, title, specificPosition);
    this.tabs.set(tabId, tabElement);
    this.tabStates.set(tabId, tabState);
    this.refreshTabIndexBadges();

    // Apply position visualization immediately if we have position data
    if (specificPosition) {
      this.updateTabPositionVisualization(
        tabId,
        specificPosition.chromosome,
        specificPosition.start,
        specificPosition.end
      );
    } else if (this.genomeBrowser.currentChromosome && this.genomeBrowser.currentPosition) {
      // Use current browser position if no specific position provided
      this.updateTabPositionVisualization(
        tabId,
        this.genomeBrowser.currentChromosome,
        this.genomeBrowser.currentPosition.start + 1,
        this.genomeBrowser.currentPosition.end
      );
    }

    // Switch to new tab
    this.switchToTab(tabId);

    console.log(`Created new tab: ${tabId} - ${title} (same genome, different position)`);
    return tabId;
  }

  /**
   * Create tab DOM element
   */
  createTabElement(tabId, title) {
    const tab = document.createElement('div');
    tab.className = 'genome-tab';
    tab.dataset.tabId = tabId;
    const tabIndex = this.tabs.has(tabId) ? Array.from(this.tabs.keys()).indexOf(tabId) : this.tabs.size;

    tab.innerHTML = `
            <span class="tab-index-badge" title="LLM tab_index ${tabIndex}" aria-label="LLM tab_index ${tabIndex}">${tabIndex}</span>
            <span class="tab-title"></span>
            <div class="tab-position-visualization">
                <div class="chromosome-track" title="Chromosome position indicator">
                    <div class="position-indicator"></div>
                </div>
            </div>
            <button class="tab-close-button" title="Close tab">
                <i class="fas fa-times"></i>
            </button>
        `;
    tab.querySelector('.tab-title').textContent = title;

    // Add event listeners
    tab.addEventListener('click', e => {
      if (!e.target.closest('.tab-close-button')) {
        this.switchToTab(tabId);
      }
    });

    const closeButton = tab.querySelector('.tab-close-button');
    closeButton.addEventListener('click', e => {
      e.stopPropagation();
      this.closeTab(tabId);
    });

    // Initialize position indicator with default visibility
    this.initializeTabPositionVisualization(tab);

    // Apply animation setting
    if (this.positionIndicatorSettings.enableAnimations) {
      tab.classList.add('animations-enabled');
    }

    return tab;
  }

  /**
   * Refresh visible 0-based tab indexes used by LLM tab_index parameters.
   */
  refreshTabIndexBadges() {
    Array.from(this.tabs.entries()).forEach(([tabId, tabElement], index) => {
      const badge = tabElement.querySelector('.tab-index-badge');
      if (!badge) return;
      badge.textContent = String(index);
      badge.title = `LLM tab_index ${index}`;
      badge.setAttribute('aria-label', `LLM tab_index ${index}`);
      tabElement.dataset.tabIndex = String(index);
    });
  }

  /**
   * Create tab state inheriting current genome data for position-based browsing
   */
  createTabState(tabId, title, specificPosition = null) {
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
    const currentSidebarVisible = !document.getElementById('sidebar')?.classList.contains('hidden');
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
      id: tabId,
      title: title,
      isActive: false,
      isLoading: false,

      // Inherit genome data state from current browser (shared across all tabs)
      genomeData: currentGenome,
      currentChromosome: currentChromosome,
      currentSequence: currentGenome,
      currentAnnotations: currentAnnotations,
      currentVariants: currentVariants,
      currentPosition: position,

      // Reference shared managers (these are shared across all tabs)
      readsManager: this.genomeBrowser.readsManager,
      currentWIGTracks: this.genomeBrowser.currentWIGTracks || {},
      wigTrackOrder: this.genomeBrowser.wigTrackOrder || [],

      // File management state (shared references to loaded files)
      loadedFiles: this.genomeBrowser.loadedFiles || [],
      annotationTracks: this.genomeBrowser.annotationTracks || [],

      // UI state (inherit current state but keep independent)
      sidebarVisible: currentSidebarVisible,
      activeTrackTypes: currentTrackTypes,

      // Track management state (independent per tab)
      trackVisibility: currentTrackVisibility,
      featureVisibility: currentFeatureVisibility,
      trackSettings: this.genomeBrowser.trackRenderer
        ? this.deepCopyTrackSettings(this.genomeBrowser.trackRenderer.trackSettings)
        : {},
      headerStates: this.genomeBrowser.trackRenderer
        ? new Map(this.genomeBrowser.trackRenderer.headerStates)
        : new Map(),
      trackOrder: this.getTrackOrder(), // Store track display order
      trackSizes: {}, // Store track heights per tab

      // History for navigation (start fresh for each tab)
      navigationHistory: [],
      historyIndex: -1,

      // Positional region highlights (independent per tab, session-only)
      highlights: [],

      // Chat and AI state (start fresh for each tab)
      chatHistory: [],
      selectedGene: null,
      selectedRead: null,

      // Sidebar state (independent per tab)
      sidebarPanels: {
        geneDetailsSection: { visible: false, content: null },
        primerDetailsSection: { visible: false, content: null },
        readDetailsSection: { visible: false, content: null },
        variantDetailsSection: { visible: false, content: null },
        searchResultsSection: { visible: false, content: null },
        // Shown by default in the markup, so a new tab keeps whatever the user has now
        operonsSection: { visible: this.isSidebarSectionShown('operonsSection'), content: null },
      },

      // Search results data (independent per tab)
      searchResults: [],

      // "Operons in View" entries (independent per tab). A tab opened at the
      // current window starts from what is on screen; any other position is
      // filled in when its gene track renders.
      operonsInView: specificPosition ? [] : this.getActiveTabOperonsInView(),

      // Created timestamp
      createdAt: new Date(),
      lastAccessedAt: new Date(),
    };
  }

  /**
   * Switch to a specific tab
   */
  switchToTab(tabId) {
    if (!this.tabs.has(tabId)) return;

    // Save current tab state if there's an active tab
    if (this.activeTabId) {
      this.saveCurrentTabState();

      // Cache current tab content if caching is enabled
      if (this.cacheSettings.enabled) {
        this.cacheTabContent(this.activeTabId);
      }

      this.setTabActive(this.activeTabId, false);
    }

    // Switch to new tab
    this.activeTabId = tabId;
    this.setTabActive(tabId, true);

    // Try to restore from cache first, then fallback to full restore
    if (this.cacheSettings.enabled && this.restoreFromCache(tabId)) {
      console.log(`Restored tab ${tabId} from cache`);
    } else {
      // Restore tab state with full rendering
      this.restoreTabState(tabId);
    }

    this.genomeBrowser.plasmidView?.refresh();

    // Update last accessed time and position visualization
    const tabState = this.tabStates.get(tabId);
    if (tabState) {
      tabState.lastAccessedAt = new Date();

      // Update position visualization for the current tab
      if (tabState.currentChromosome && tabState.currentPosition) {
        this.updateTabPositionVisualization(
          tabId,
          tabState.currentChromosome,
          tabState.currentPosition.start + 1,
          tabState.currentPosition.end
        );
      }
    }

    // Persist active tab change if enabled
    if (this.isPersistenceEnabled && this.configManager) {
      this.configManager.setActiveTab(tabId);
    }

    console.log(`Switched to tab: ${tabId}`);
  }

  /**
   * Set tab active state in UI
   */
  setTabActive(tabId, isActive) {
    const tabElement = this.tabs.get(tabId);
    if (tabElement) {
      if (isActive) {
        tabElement.classList.add('active');
        // Scroll tab into view if needed
        this.scrollTabIntoView(tabElement);
      } else {
        tabElement.classList.remove('active');
      }
    }

    // Update tab state
    const tabState = this.tabStates.get(tabId);
    if (tabState) {
      tabState.isActive = isActive;
    }
  }

  /**
   * Close a tab
   */
  closeTab(tabId) {
    if (!this.tabs.has(tabId)) return;

    // Prevent closing the last tab
    if (this.tabs.size <= 1) {
      console.log('Cannot close last tab');
      return;
    }

    // Remove tab element
    const tabElement = this.tabs.get(tabId);
    if (tabElement) {
      tabElement.remove();
    }

    // Clean up state and cache
    this.tabs.delete(tabId);
    this.tabStates.delete(tabId);
    this.clearTabCache(tabId);
    this.refreshTabIndexBadges();

    // Remove from persistent storage if enabled
    if (this.isPersistenceEnabled && this.configManager) {
      this.configManager.removeTabState(tabId);
    }

    // If closing active tab, switch to another tab
    if (this.activeTabId === tabId) {
      const remainingTabIds = Array.from(this.tabs.keys());
      if (remainingTabIds.length > 0) {
        this.switchToTab(remainingTabIds[0]);
      }
    }

    console.log(`Closed tab: ${tabId}`);
  }

  /**
   * Switch to next/previous tab
   */
  switchToNextTab(reverse = false) {
    const tabIds = Array.from(this.tabs.keys());
    const currentIndex = tabIds.indexOf(this.activeTabId);

    if (currentIndex === -1) return;

    let nextIndex;
    if (reverse) {
      nextIndex = currentIndex > 0 ? currentIndex - 1 : tabIds.length - 1;
    } else {
      nextIndex = currentIndex < tabIds.length - 1 ? currentIndex + 1 : 0;
    }

    this.switchToTab(tabIds[nextIndex]);
  }

  /**
   * Save current genome browser state to active tab
   */
  saveCurrentTabState() {
    if (!this.activeTabId) return;

    const tabState = this.tabStates.get(this.activeTabId);
    if (!tabState) return;

    try {
      // Save position-specific state (unique per tab)
      tabState.currentChromosome = this.genomeBrowser.currentChromosome;
      tabState.currentPosition = { ...this.genomeBrowser.currentPosition };

      // Update shared data references (same across all tabs)
      tabState.currentSequence = this.genomeBrowser.currentSequence;
      tabState.currentAnnotations = this.genomeBrowser.currentAnnotations;
      tabState.currentVariants = this.genomeBrowser.currentVariants;
      tabState.currentWIGTracks = this.genomeBrowser.currentWIGTracks;
      tabState.wigTrackOrder = this.genomeBrowser.wigTrackOrder || [];
      tabState.loadedFiles = this.genomeBrowser.loadedFiles;
      tabState.annotationTracks = this.genomeBrowser.annotationTracks;

      // Save UI state (independent per tab)
      tabState.sidebarVisible = !document.getElementById('sidebar').classList.contains('hidden');

      // Save track management state (independent per tab)
      tabState.trackVisibility = { ...this.genomeBrowser.trackVisibility };
      tabState.visibleTracks = new Set(this.genomeBrowser.visibleTracks); // Save the entire Set including instances
      tabState.featureVisibility = this.genomeBrowser.geneFilters
        ? { ...this.genomeBrowser.geneFilters }
        : { ...this.genomeBrowser.featureVisibility };
      tabState.trackOrder = this.getTrackOrder();

      // Save track renderer states (independent per tab)
      if (this.genomeBrowser.trackRenderer) {
        tabState.trackSettings = this.deepCopyTrackSettings(this.genomeBrowser.trackRenderer.trackSettings);
        tabState.headerStates = new Map(this.genomeBrowser.trackRenderer.headerStates);
      }

      // Save selected items (unique per tab)
      tabState.selectedGene = this.genomeBrowser.selectedGene;
      tabState.selectedRead = this.genomeBrowser.selectedRead;

      // Save positional region highlights (unique per tab, session-only)
      tabState.highlights = Array.isArray(this.genomeBrowser.highlights)
        ? this.genomeBrowser.highlights.map(h => ({ ...h }))
        : [];

      // Save sidebar panel states (unique per tab)
      this.saveSidebarPanelStates(tabState);

      console.log(
        `Saved state for tab: ${this.activeTabId} at position ${tabState.currentChromosome}:${tabState.currentPosition.start}-${tabState.currentPosition.end}`
      );

      // Persist to ConfigManager if enabled
      this.persistTabState();
    } catch (error) {
      console.error('Error saving tab state:', error);
    }
  }

  /**
   * Restore genome browser state from tab
   */
  restoreTabState(tabId) {
    const tabState = this.tabStates.get(tabId);
    if (!tabState) return;

    try {
      // Restore position-specific state (unique per tab)
      this.genomeBrowser.currentChromosome = tabState.currentChromosome;
      this.genomeBrowser.currentPosition = { ...tabState.currentPosition };

      // Restore shared data (same across all tabs - ensure all tabs see latest data)
      this.genomeBrowser.currentSequence = tabState.currentSequence;
      this.genomeBrowser.currentAnnotations = tabState.currentAnnotations;
      this.genomeBrowser.currentVariants = tabState.currentVariants;
      this.genomeBrowser.currentWIGTracks = tabState.currentWIGTracks;
      this.genomeBrowser.wigTrackOrder = tabState.wigTrackOrder || [];
      this.genomeBrowser.loadedFiles = tabState.loadedFiles;
      this.genomeBrowser.annotationTracks = tabState.annotationTracks || [];

      // Restore UI state
      const sidebar = document.getElementById('sidebar');
      if (tabState.sidebarVisible) {
        sidebar.classList.remove('hidden');
      } else {
        sidebar.classList.add('hidden');
      }

      // Restore track management state (independent per tab)
      if (tabState.trackVisibility) {
        this.genomeBrowser.trackVisibility = { ...tabState.trackVisibility };
      }

      if (tabState.visibleTracks) {
        // Restore the entire Set (includes instances like annotation_track_1)
        this.genomeBrowser.visibleTracks = new Set(tabState.visibleTracks);
      } else if (tabState.trackVisibility) {
        // Backward compatibility: build visibleTracks from trackVisibility object
        this.genomeBrowser.visibleTracks = new Set();
        Object.entries(tabState.trackVisibility).forEach(([trackType, isVisible]) => {
          if (isVisible) {
            const trackName = trackType === 'wig' ? 'wigTracks' : trackType;
            this.genomeBrowser.visibleTracks.add(trackName);
          }
        });
      }
      if (tabState.featureVisibility) {
        this.genomeBrowser.featureVisibility = { ...tabState.featureVisibility };
        this.genomeBrowser.geneFilters = { ...tabState.featureVisibility }; // Keep in sync
      }

      // Restore track renderer states (independent per tab)
      if (this.genomeBrowser.trackRenderer && tabState.trackSettings) {
        this.genomeBrowser.trackRenderer.trackSettings = this.deepCopyTrackSettings(tabState.trackSettings);
        if (tabState.headerStates) {
          // Handle both Map and Object formats for backward compatibility
          if (tabState.headerStates instanceof Map) {
            this.genomeBrowser.trackRenderer.headerStates = new Map(tabState.headerStates);
          } else if (typeof tabState.headerStates === 'object') {
            // Convert from persisted object format back to Map
            this.genomeBrowser.trackRenderer.headerStates = new Map(Object.entries(tabState.headerStates));
          }
        }

        // Sync circular mode to NavigationManager for proper tab isolation
        const circularMode = tabState.trackSettings?.genes?.circularMode || false;
        if (this.genomeBrowser.navigationManager) {
          this.genomeBrowser.navigationManager.setCircularMode(circularMode);
        }
      }

      // Restore selected items (unique per tab)
      this.genomeBrowser.selectedGene = tabState.selectedGene;
      this.genomeBrowser.selectedRead = tabState.selectedRead;

      // Restore positional region highlights (unique per tab, session-only).
      // The subsequent refreshCurrentView() repaints them via displayGenomeView.
      this.genomeBrowser.highlights = Array.isArray(tabState.highlights)
        ? tabState.highlights.map(h => ({ ...h }))
        : [];

      // Synchronize UI checkboxes with the restored visibility state
      if (this.genomeBrowser.updateTrackVisibilityUI) {
        this.genomeBrowser.updateTrackVisibilityUI();
      }

      // Restore sidebar panel states (unique per tab)
      this.restoreSidebarPanelStates(tabState);

      // Update chromosome selector to match tab state
      const chromosomeSelect = document.getElementById('chromosomeSelect');
      if (chromosomeSelect && tabState.currentChromosome) {
        chromosomeSelect.value = tabState.currentChromosome;
      }

      // Update track visibility controls in UI
      this.updateTrackVisibilityControls();

      // Note: Track order is now handled directly by displayGenomeView
      // which uses the tabState.trackOrder as its primary source of truth.

      // Refresh the display if there's genome data
      if (tabState.currentSequence && tabState.currentChromosome) {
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
        `Restored state for tab: ${tabId} at position ${tabState.currentChromosome}:${tabState.currentPosition.start}-${tabState.currentPosition.end}`
      );
    } catch (error) {
      console.error('Error restoring tab state:', error);
    }
  }

  /**
   * Update tab title
   */
  updateTabTitle(tabId, newTitle) {
    const tabElement = this.tabs.get(tabId);
    if (tabElement) {
      const titleElement = tabElement.querySelector('.tab-title');
      if (titleElement) {
        titleElement.textContent = newTitle;
      }
    }

    const tabState = this.tabStates.get(tabId);
    if (tabState) {
      tabState.title = newTitle;
    }
  }

  /**
   * Update current tab title based on position (called when user navigates)
   * @param {string} chromosome - Chromosome name
   * @param {number} start - Start position (1-based)
   * @param {number} end - End position
   * @param {object} options - Optional parameters
   * @param {string} options.source - Navigation source: 'ruler', 'zoom', 'drag', 'navigation', etc.
   */
  updateCurrentTabPosition(chromosome, start, end, options = {}) {
    if (!this.activeTabId) return;

    const { source = 'unknown' } = options;
    const tabState = this.tabStates.get(this.activeTabId);

    // Check if current title is in gene name mode (mode 2)
    const isGeneNameMode = tabState && tabState.title && tabState.title.startsWith('Gene: ');

    // Only override gene name titles when navigation comes from the ruler
    // For zoom, drag, and other navigation methods, preserve the gene name
    if (isGeneNameMode && source !== 'ruler') {
      // Update position in state but keep the gene name title
      if (tabState) {
        tabState.currentChromosome = chromosome;
        tabState.currentPosition = { start, end };
        tabState.lastAccessedAt = new Date();
      }

      // Still update position visualization and cache
      this.updateTabPositionVisualization(this.activeTabId, chromosome, start, end);
      if (this.cacheSettings.enabled) {
        this.clearTabCache(this.activeTabId);
      }
      this.updateCurrentTabTrackState();

      console.log(`Preserved gene name title for tab ${this.activeTabId} during ${source} navigation`);
      return;
    }

    // Generate position-based title (mode 1)
    const positionTitle = `${chromosome}:${start.toLocaleString()}-${end.toLocaleString()}`;

    // Update current tab title
    this.updateTabTitle(this.activeTabId, positionTitle);

    // Update tab state position
    if (tabState) {
      tabState.currentChromosome = chromosome;
      tabState.currentPosition = { start, end };
      tabState.lastAccessedAt = new Date();
    }

    // Update position visualization
    this.updateTabPositionVisualization(this.activeTabId, chromosome, start, end);

    // Clear cache for this tab since position changed
    if (this.cacheSettings.enabled) {
      this.clearTabCache(this.activeTabId);
    }

    // Also update track visibility and settings in tab state
    this.updateCurrentTabTrackState();

    console.log(`Updated tab ${this.activeTabId} position to: ${positionTitle} (source: ${source})`);
  }

  /**
   * Update current tab's track state when changes occur
   */
  updateCurrentTabTrackState() {
    if (!this.activeTabId) return;

    const tabState = this.tabStates.get(this.activeTabId);
    if (!tabState) return;

    try {
      // Update track visibility
      if (this.genomeBrowser.trackVisibility) {
        tabState.trackVisibility = { ...this.genomeBrowser.trackVisibility };
      }

      if (this.genomeBrowser.visibleTracks) {
        tabState.visibleTracks = new Set(this.genomeBrowser.visibleTracks);
      }

      // Update feature visibility
      if (this.genomeBrowser.geneFilters) {
        tabState.featureVisibility = { ...this.genomeBrowser.geneFilters };
      } else if (this.genomeBrowser.featureVisibility) {
        tabState.featureVisibility = { ...this.genomeBrowser.featureVisibility };
      }

      // Update track settings
      if (this.genomeBrowser.trackRenderer && this.genomeBrowser.trackRenderer.trackSettings) {
        tabState.trackSettings = this.deepCopyTrackSettings(this.genomeBrowser.trackRenderer.trackSettings);
      }

      // Update track order - ensure we get the most current order
      const currentTrackOrder = this.getTrackOrder();
      // Only update if we actually got a valid order from DOM
      if (currentTrackOrder && currentTrackOrder.length > 0) {
        tabState.trackOrder = currentTrackOrder;
        console.log(`Updated track order for tab ${this.activeTabId}:`, currentTrackOrder);
      } else {
        console.log(`No tracks found in DOM for tab ${this.activeTabId}, keeping existing order:`, tabState.trackOrder);
      }

      // Update header states
      if (this.genomeBrowser.trackRenderer && this.genomeBrowser.trackRenderer.headerStates) {
        tabState.headerStates = new Map(this.genomeBrowser.trackRenderer.headerStates);
      }

      tabState.lastAccessedAt = new Date();

      console.log(`Updated track state for tab: ${this.activeTabId}`);
    } catch (error) {
      console.error('Error updating tab track state:', error);
    }
  }

  /**
   * Create a new tab for a specific gene or position
   */
  createTabForPosition(chromosome, start, end, title = null) {
    if (!title) {
      title = `${chromosome}:${start.toLocaleString()}-${end.toLocaleString()}`;
    }

    const specificPosition = { chromosome, start: start - 1, end }; // Convert to 0-based internally
    return this.createNewTab(title, specificPosition);
  }

  /**
   * Create a new tab focused on a specific gene
   */
  createTabForGene(gene, padding = 500, title = null) {
    const newStart = Math.max(0, gene.start - padding);
    const newEnd = gene.end + padding;
    const finalTitle = title || `Gene: ${gene.name || gene.id || 'Unknown'}`;

    return this.createTabForPosition(
      gene.chromosome || this.genomeBrowser.currentChromosome,
      newStart + 1,
      newEnd,
      finalTitle
    );
  }

  /**
   * Set tab loading state
   */
  setTabLoading(tabId, isLoading) {
    const tabElement = this.tabs.get(tabId);
    if (tabElement) {
      if (isLoading) {
        tabElement.classList.add('loading');
      } else {
        tabElement.classList.remove('loading');
      }
    }

    const tabState = this.tabStates.get(tabId);
    if (tabState) {
      tabState.isLoading = isLoading;
    }
  }

  /**
   * Scroll tab into view
   */
  scrollTabIntoView(tabElement) {
    if (!tabElement) return;

    const container = this.tabContainer;
    const containerRect = container.getBoundingClientRect();
    const tabRect = tabElement.getBoundingClientRect();

    if (tabRect.left < containerRect.left) {
      container.scrollLeft -= containerRect.left - tabRect.left + 20;
    } else if (tabRect.right > containerRect.right) {
      container.scrollLeft += tabRect.right - containerRect.right + 20;
    }
  }

  /**
   * Get current active tab state
   */
  getCurrentTabState() {
    return this.tabStates.get(this.activeTabId);
  }

  /**
   * Handle track visibility change (called from UI)
   */
  onTrackVisibilityChanged() {
    this.updateCurrentTabTrackState();
    // Clear cache since track state changed
    if (this.cacheSettings.enabled && this.activeTabId) {
      this.clearTabCache(this.activeTabId);
    }
  }

  /**
   * Handle track settings change (called from settings modals)
   */
  onTrackSettingsChanged() {
    this.updateCurrentTabTrackState();
    // Clear cache since track settings changed
    if (this.cacheSettings.enabled && this.activeTabId) {
      this.clearTabCache(this.activeTabId);
    }
  }

  /**
   * Handle track order change specifically (called after drag & drop)
   */
  onTrackOrderChanged(newOrder) {
    if (!this.activeTabId) return;

    const tabState = this.tabStates.get(this.activeTabId);
    if (!tabState) return;

    try {
      // Normalize track order to ensure consistent keys (e.g. 'wig' -> 'wigTracks')
      const normalizedOrder = newOrder.map(type => this._trackTypeMap[type] || type);

      // Update track order immediately with the provided order
      tabState.trackOrder = [...normalizedOrder];
      tabState.lastAccessedAt = new Date();

      console.log(`Track order updated for tab ${this.activeTabId}:`, normalizedOrder);

      // Clear cache since track order changed
      if (this.cacheSettings.enabled) {
        this.clearTabCache(this.activeTabId);
      }
    } catch (error) {
      console.error('Error updating track order for tab:', error);
    }
  }

  /**
   * Called when a track is resized in the UI
   */
  onTrackSizeChanged(trackType, height) {
    if (!this.activeTabId) return;

    const tabState = this.tabStates.get(this.activeTabId);
    if (!tabState) return;

    // Normalize track type
    const normalizedType = this._trackTypeMap[trackType] || trackType;

    if (!tabState.trackSizes) tabState.trackSizes = {};
    tabState.trackSizes[normalizedType] = height;

    console.log(`Track size updated for tab ${this.activeTabId}: ${normalizedType} = ${height}`);
  }

  /**
   * Get all tab information
   */
  getAllTabs() {
    return Array.from(this.tabs.keys()).map(tabId => {
      const tabState = this.tabStates.get(tabId);
      return {
        id: tabId,
        title: tabState?.title || 'Unknown',
        isActive: tabId === this.activeTabId,
        isLoading: tabState?.isLoading || false,
        hasGenomeData: !!tabState?.currentSequence,
      };
    });
  }

  /**
   * Handle initial genome loading (updates all existing tabs with genome data)
   */
  onGenomeLoaded(genomeData, filename) {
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

    // Update all existing tabs with the new genome data
    this.tabStates.forEach((tabState, tabId) => {
      // Update genome data in all tabs
      tabState.genomeData = genomeData;
      tabState.currentSequence = genomeData;
      tabState.currentAnnotations = this.genomeBrowser.currentAnnotations;
      tabState.plasmidViewOpen = false;
      tabState.lastAccessedAt = new Date();
    });

    // If this is the first genome being loaded and current tab is "Welcome",
    // update it with an appropriate initial position
    if (this.activeTabId) {
      const activeState = this.tabStates.get(this.activeTabId);
      if (activeState && activeState.title === 'Welcome') {
        // Set initial position for the welcome tab
        const firstChr = Object.keys(genomeData)[0];
        if (firstChr) {
          const chrLength = genomeData[firstChr].length;
          const initialEnd = Math.min(1000, chrLength);
          this.updateCurrentTabPosition(firstChr, 1, initialEnd, { source: 'navigation' });
        }
      }
    }

    console.log(`Updated all tabs with new genome data from: ${filename}`);

    // Multi-window support: Report the loaded genome name to main process for WindowRegistry
    const genomeName = filename
      ? String(filename).replace(/\\/g, '/').split('/').filter(Boolean).pop()
      : Object.keys(genomeData)[0] || 'Unknown';
    // Stash on the app so late-starting/reconnecting consumers (e.g. MCPBridge) can resync
    this.genomeBrowser.currentGenomeName = genomeName;
    if (this.genomeBrowser.windowId && typeof ipcRenderer !== 'undefined') {
      ipcRenderer.send('update-window-genome-name', {
        windowId: this.genomeBrowser.windowId,
        genomeName: genomeName,
      });
      console.log(
        `📋 [TabManager] Reported genome name to main process: ${genomeName} (window: ${this.genomeBrowser.windowId})`
      );
    }

    // Also notify standalone MCP Bridge if available
    if (window.mcpBridge) {
      window.mcpBridge.reportGenomeLoaded(genomeName);
    }

    // Update position visualizations for all tabs
    this.updateAllTabVisualizations();
  }

  /**
   * Handle loading of additional files (VCF, BAM, WIG) - share across all tabs
   */
  onAdditionalFileLoaded(fileType, fileData, filename) {
    // Update all existing tabs with the new file data
    this.tabStates.forEach((tabState, tabId) => {
      switch (fileType) {
        case 'variant':
        case 'vcf':
          tabState.currentVariants = this.genomeBrowser.currentVariants;
          break;
        case 'reads':
        case 'bam':
        case 'sam':
          // ReadsManager is shared, so just update the reference
          tabState.readsManager = this.genomeBrowser.readsManager;
          break;
        case 'wig':
          tabState.currentWIGTracks = this.genomeBrowser.currentWIGTracks;
          tabState.wigTrackOrder = this.genomeBrowser.wigTrackOrder || [];
          break;
      }

      // Update loadedFiles list
      tabState.loadedFiles = this.genomeBrowser.loadedFiles;
      tabState.lastAccessedAt = new Date();
    });

    console.log(`Updated all tabs with new ${fileType} data from: ${filename}`);
  }

  /**
   * Update the search results for the current tab
   */
  updateCurrentTabSearchResults(results, query = '') {
    if (!this.activeTabId) return;

    const tabState = this.tabStates.get(this.activeTabId);
    if (!tabState) return;

    tabState.searchResults = [...results];
    tabState.searchQuery = query;
    tabState.lastAccessedAt = new Date();
  }

  /**
   * Get the search results for the current tab
   */
  getCurrentTabSearchResults() {
    if (!this.activeTabId) return [];

    const tabState = this.tabStates.get(this.activeTabId);
    if (!tabState) return [];

    return tabState.searchResults;
  }

  /**
   * Cache current tab content
   *
   * The live nodes are moved into a DocumentFragment instead of being
   * serialized to HTML. Re-parsing an HTML string produces fresh elements that
   * have lost every listener TrackRenderer/NavigationManager bound to them, so
   * a tab restored that way could no longer be dragged and its features could
   * not be clicked (document-level handlers such as wheel zoom kept working,
   * which is what made the breakage look partial). Moving the original nodes
   * keeps listeners, canvas bitmaps and inline styling intact.
   */
  cacheTabContent(tabId) {
    if (!this.cacheSettings.enabled) return;

    const genomeViewer = document.getElementById('genomeViewer');
    if (!genomeViewer) return;

    // In plasmid mode the retained linear tracks may describe an earlier viewport.
    if (genomeViewer.hidden || !genomeViewer.firstChild) {
      this.tabCache.delete(tabId);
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
    this.tabCache.set(tabId, {
      fragment,
      scrollPositions,
      timestamp: Date.now(),
      tabId: tabId,
      position: this.tabStates.get(tabId)?.currentPosition ? { ...this.tabStates.get(tabId).currentPosition } : null,
    });

    // Enforce cache size limit
    this.enforeCacheLimit();

    console.log(`Cached content for tab: ${tabId}`);
  }

  /**
   * Restore tab content from cache
   */
  restoreFromCache(tabId) {
    if (!this.cacheSettings.enabled) return false;

    const cached = this.tabCache.get(tabId);
    if (!cached) return false;

    // A fragment is emptied when its children are moved back into the document,
    // so an entry without children can no longer be replayed
    if (!cached.fragment || !cached.fragment.firstChild) {
      this.tabCache.delete(tabId);
      return false;
    }

    // Check if cache is still valid (not expired)
    if (Date.now() - cached.timestamp > this.cacheSettings.cacheTimeout) {
      this.tabCache.delete(tabId);
      return false;
    }

    // Verify the cached position matches current tab state
    const tabState = this.tabStates.get(tabId);
    if (!tabState || !cached.position) return false;

    if (
      cached.position.start !== tabState.currentPosition?.start ||
      cached.position.end !== tabState.currentPosition?.end
    ) {
      // Position changed, cache is invalid
      this.tabCache.delete(tabId);
      return false;
    }

    // Restore cached content
    const genomeViewer = document.getElementById('genomeViewer');
    if (genomeViewer) {
      // Moving the fragment's children back re-attaches the original elements
      // together with their event listeners
      genomeViewer.replaceChildren(cached.fragment);

      // The entry is now spent; the next switch away re-caches the live nodes
      this.tabCache.delete(tabId);

      cached.scrollPositions.forEach(({ element, top, left }) => {
        if (element.isConnected) {
          element.scrollTop = top;
          element.scrollLeft = left;
        }
      });

      // Restore UI state from tab state
      this.restoreUIStateOnly(tabId);

      return true;
    }

    return false;
  }

  /**
   * Restore only UI state without full rendering
   */
  restoreUIStateOnly(tabId) {
    const tabState = this.tabStates.get(tabId);
    if (!tabState) return;

    try {
      // Restore basic genome browser state
      this.genomeBrowser.currentChromosome = tabState.currentChromosome;
      this.genomeBrowser.currentPosition = { ...tabState.currentPosition };
      this.genomeBrowser.currentSequence = tabState.currentSequence;
      this.genomeBrowser.currentAnnotations = tabState.currentAnnotations;
      this.genomeBrowser.currentVariants = tabState.currentVariants;
      this.genomeBrowser.currentWIGTracks = tabState.currentWIGTracks;
      this.genomeBrowser.wigTrackOrder = tabState.wigTrackOrder || [];

      // Restore sidebar state
      const sidebar = document.getElementById('sidebar');
      if (tabState.sidebarVisible) {
        sidebar.classList.remove('hidden');
      } else {
        sidebar.classList.add('hidden');
      }

      // Restore track management state
      if (tabState.trackVisibility) {
        this.genomeBrowser.trackVisibility = { ...tabState.trackVisibility };
        // Also sync with visibleTracks
        this.genomeBrowser.visibleTracks = new Set();
        Object.entries(tabState.trackVisibility).forEach(([trackType, isVisible]) => {
          if (isVisible) {
            // Map track names to match visibleTracks naming convention
            const trackName = trackType === 'wig' ? 'wigTracks' : trackType;
            this.genomeBrowser.visibleTracks.add(trackName);
          }
        });
      }
      if (tabState.featureVisibility) {
        this.genomeBrowser.featureVisibility = { ...tabState.featureVisibility };
        this.genomeBrowser.geneFilters = { ...tabState.featureVisibility }; // Keep in sync
      }

      // Synchronize UI checkboxes with the restored visibility state
      if (this.genomeBrowser.updateTrackVisibilityUI) {
        this.genomeBrowser.updateTrackVisibilityUI();
      }

      // Restore track renderer states
      if (this.genomeBrowser.trackRenderer && tabState.trackSettings) {
        this.genomeBrowser.trackRenderer.trackSettings = this.deepCopyTrackSettings(tabState.trackSettings);
        if (tabState.headerStates) {
          this.genomeBrowser.trackRenderer.headerStates = new Map(tabState.headerStates);
        }
      }

      // Update chromosome selector
      const chromosomeSelect = document.getElementById('chromosomeSelect');
      if (chromosomeSelect && tabState.currentChromosome) {
        chromosomeSelect.value = tabState.currentChromosome;
      }

      // Restore selected items
      this.genomeBrowser.selectedGene = tabState.selectedGene;
      this.genomeBrowser.selectedRead = tabState.selectedRead;

      // Sidebar panels live outside #genomeViewer, so the cached DOM does not
      // carry them; without this the previous tab's panels stay on screen.
      this.restoreSidebarPanelStates(tabState);

      // Update track visibility controls in UI
      this.updateTrackVisibilityControls();

      // The docked sequence panel and the statistics box live outside
      // #genomeViewer, so the cached track DOM alone would leave them showing
      // the previous tab's window.
      const chromosome = tabState.currentChromosome;
      const sequence = chromosome ? this.genomeBrowser.currentSequence?.[chromosome] : null;
      if (sequence) {
        this.genomeBrowser.plasmidView?.refresh();
        this.genomeBrowser.updateStatistics?.(chromosome, sequence);
        this.genomeBrowser.handleBottomSequencePanel?.(chromosome, sequence);
      }

      // Force update rulers with correct position
      this.updateRulersForPosition(tabState.currentChromosome, tabState.currentPosition);

      console.log(`Restored UI state for tab: ${tabId}`);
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
    console.log('🔧 [TabManager] Initializing track drag-and-drop functionality');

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
      console.warn('🔧 [TabManager] Track controls container not found for drag-and-drop setup');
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

        console.log('🔧 [TabManager] Started dragging track:', item.querySelector('span').textContent);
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

        console.log('🔧 [TabManager] Finished dragging track');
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
            `🔧 [TabManager] Drop operation: ${dropPosition}, draggedIndex: ${draggedIndex}, targetIndex: ${targetIndex}`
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
      '✅ [TabManager] Enhanced track drag-and-drop functionality initialized for',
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
   * Persist current tab state to ConfigManager
   */
  async persistTabState() {
    if (!this.isPersistenceEnabled || !this.configManager || !this.activeTabId) {
      return;
    }

    try {
      const tabState = this.tabStates.get(this.activeTabId);
      if (tabState) {
        // Create a clean copy for persistence (remove non-serializable data)
        const persistableState = {
          ...tabState,
          // Convert Map to regular object for JSON serialization
          headerStates: tabState.headerStates ? Object.fromEntries(tabState.headerStates) : {},
        };

        // Remove function references and other non-serializable data
        delete persistableState.readsManager;
        delete persistableState.loadedFiles;

        await this.configManager.setTabState(this.activeTabId, persistableState);
      }
    } catch (error) {
      console.error('Error persisting tab state:', error);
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

      // Update sidebar track controls (ensure tab independence)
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
        Object.keys(this.genomeBrowser.featureVisibility).forEach(featureType => {
          const checkbox = document.getElementById(`show${featureType.charAt(0).toUpperCase() + featureType.slice(1)}`);
          if (checkbox) {
            checkbox.checked = this.genomeBrowser.featureVisibility[featureType];
          }
        });
      }

      console.log('Updated track visibility controls including sidebar track controls');
    } catch (error) {
      console.error('Error updating track visibility controls:', error);
    }
  }

  /**
   * Update rulers to show correct position for cached tabs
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
    if (this.tabCache.size <= this.cacheSettings.maxCacheSize) return;

    // Sort by timestamp and remove oldest entries
    const sortedEntries = Array.from(this.tabCache.entries()).sort((a, b) => a[1].timestamp - b[1].timestamp);

    const toRemove = this.tabCache.size - this.cacheSettings.maxCacheSize;
    for (let i = 0; i < toRemove; i++) {
      this.tabCache.delete(sortedEntries[i][0]);
    }

    console.log(`Removed ${toRemove} entries from tab cache`);
  }

  /**
   * Clear cache for a specific tab
   */
  clearTabCache(tabId) {
    this.tabCache.delete(tabId);
    console.log(`Cleared cache for tab: ${tabId}`);
  }

  /**
   * Clear all tab cache
   */
  clearAllCache() {
    this.tabCache.clear();
    console.log('Cleared all tab cache');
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
        .setTabSettings({ cacheSettings: { ...this.cacheSettings } })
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
        .setTabSettings({
          positionIndicatorSettings: this.positionIndicatorSettings,
        })
        .catch(error => {
          console.error('Failed to save position indicator settings:', error);
        });
    }

    console.log('Position indicator settings updated:', this.positionIndicatorSettings);
  }

  /**
   * Apply position indicator settings to all existing tabs
   */
  applyPositionIndicatorSettings() {
    // Update CSS custom properties for global styling
    const root = document.documentElement;
    root.style.setProperty('--tab-indicator-height', `${this.positionIndicatorSettings.height}px`);
    root.style.setProperty('--tab-indicator-opacity', this.positionIndicatorSettings.opacity);
    root.style.setProperty('--tab-indicator-border-width', `${this.positionIndicatorSettings.borderWidth}px`);
    root.style.setProperty('--tab-track-border-radius', `${this.positionIndicatorSettings.trackBorderRadius}px`);

    // Apply settings to all existing tabs
    this.tabs.forEach((tabElement, tabId) => {
      const chromosomeTrack = tabElement.querySelector('.chromosome-track');
      const positionIndicator = tabElement.querySelector('.position-indicator');
      const tabVisualization = tabElement.querySelector('.tab-position-visualization');

      if (chromosomeTrack && positionIndicator && tabVisualization) {
        // Update visualization height
        tabVisualization.style.height = `${this.positionIndicatorSettings.height}px`;

        // Update track styling with defaults
        chromosomeTrack.style.borderRadius = `${this.positionIndicatorSettings.trackBorderRadius}px`;

        // Update indicator styling with defaults
        positionIndicator.style.opacity = this.positionIndicatorSettings.opacity;
        positionIndicator.style.borderWidth = `${this.positionIndicatorSettings.borderWidth}px`;

        // Remove/add animation class based on settings
        if (this.positionIndicatorSettings.enableAnimations) {
          tabElement.classList.add('animations-enabled');
        } else {
          tabElement.classList.remove('animations-enabled');
        }

        // If the tab has position data, re-apply the visualization
        const tabState = this.tabStates.get(tabId);
        if (tabState && tabState.currentChromosome && tabState.currentPosition) {
          this.updateTabPositionVisualization(
            tabId,
            tabState.currentChromosome,
            tabState.currentPosition.start + 1,
            tabState.currentPosition.end
          );
        }
      }
    });

    console.log('Applied position indicator settings to all tabs');
  }

  /**
   * Get cache statistics
   */
  getCacheStats() {
    return {
      enabled: this.cacheSettings.enabled,
      size: this.tabCache.size,
      maxSize: this.cacheSettings.maxCacheSize,
      timeout: this.cacheSettings.cacheTimeout,
      entries: Array.from(this.tabCache.entries()).map(([tabId, cache]) => ({
        tabId,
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
   * Initialize tab settings functionality
   */
  initializeTabSettings() {
    // Tab settings button click
    this.tabSettingsButton.addEventListener('click', () => {
      this.openTabSettingsModal();
    });

    // Tab settings modal controls
    const modal = document.getElementById('tabSettingsModal');
    const tabCacheEnabled = document.getElementById('tabCacheEnabled');
    document.getElementById('maxCacheSize');
    document.getElementById('cacheTimeout');
    // Not 'clearCacheBtn': that id belongs to General Settings > Caching.
    const clearCacheBtn = document.getElementById('clearTabCacheBtn');
    const saveTabSettingsBtn = document.getElementById('saveTabSettingsBtn');
    const resetTabSettingsBtn = document.getElementById('resetTabSettingsBtn');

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
    const enableAnimations = document.getElementById('tabHoverAnimations');

    // Modal close functionality
    const closeButtons = modal.querySelectorAll('.modal-close');
    closeButtons.forEach(btn => {
      btn.addEventListener('click', () => {
        this.closeTabSettingsModal();
      });
    });

    // Section navigation
    modal.querySelectorAll('.tab-settings-nav-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        this.showTabSettingsPane(btn.dataset.pane);
      });
    });

    // Escape closes the modal while it is on screen
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && modal.style.display === 'flex') {
        this.closeTabSettingsModal();
      }
    });

    // Reset position button functionality
    const resetPositionBtn = modal.querySelector('.reset-position-btn');
    if (resetPositionBtn) {
      resetPositionBtn.addEventListener('click', () => {
        if (this.modalDragManager) {
          this.modalDragManager.resetPosition('#tabSettingsModal');
        }
        if (this.resizableModalManager) {
          this.resizableModalManager.resetSize('#tabSettingsModal');
        }
      });
    }

    // Cache enabled toggle
    tabCacheEnabled.addEventListener('change', () => {
      const isEnabled = tabCacheEnabled.checked;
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
    saveTabSettingsBtn.addEventListener('click', () => {
      this.saveTabSettings();
    });

    // Reset settings button
    resetTabSettingsBtn.addEventListener('click', () => {
      this.resetTabSettings();
    });

    // Close modal only on close button click, not background
    modal.addEventListener('click', e => {
      if (e.target.classList.contains('modal-close')) {
        this.closeTabSettingsModal();
      }
    });
  }

  /**
   * Open tab settings modal
   */
  openTabSettingsModal() {
    const modal = document.getElementById('tabSettingsModal');

    // Make modal draggable and resizable
    if (this.modalDragManager) {
      this.modalDragManager.makeDraggable('#tabSettingsModal');
    }
    if (this.resizableModalManager) {
      this.resizableModalManager.makeResizable('#tabSettingsModal');
    }

    // Cache settings
    const tabCacheEnabled = document.getElementById('tabCacheEnabled');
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
    const enableAnimations = document.getElementById('tabHoverAnimations');

    // Populate cache settings
    tabCacheEnabled.checked = this.cacheSettings.enabled;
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
    this.showTabSettingsPane(this.activeTabSettingsPane || 'cache');

    // Show modal
    modal.style.display = 'flex';

    // Keep the cache figures live while the modal stays open
    this.startCacheStatsPolling();
  }

  /**
   * Show one settings section and hide the others
   */
  showTabSettingsPane(paneName) {
    const modal = document.getElementById('tabSettingsModal');
    if (!modal || !paneName) return;

    this.activeTabSettingsPane = paneName;

    modal.querySelectorAll('.tab-settings-nav-btn').forEach(btn => {
      const isActive = btn.dataset.pane === paneName;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
    });

    modal.querySelectorAll('.tab-settings-pane').forEach(pane => {
      pane.classList.toggle('active', pane.dataset.pane === paneName);
    });

    // The docked preview only illustrates the appearance sections
    const preview = document.getElementById('tabSettingsPreview');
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
   * Close tab settings modal
   */
  closeTabSettingsModal() {
    const modal = document.getElementById('tabSettingsModal');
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
    const cachedTabsCount = document.getElementById('cachedTabsCount');
    const cacheSizeInfo = document.getElementById('cacheSizeInfo');
    const cacheOldestEntry = document.getElementById('cacheOldestEntry');

    if (cachedTabsCount) cachedTabsCount.textContent = stats.enabled ? stats.size : 'Off';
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
    const enableAnimations = document.getElementById('tabHoverAnimations').checked;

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
   * Save tab settings
   */
  saveTabSettings() {
    const tabCacheEnabled = document.getElementById('tabCacheEnabled');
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
    const enableAnimations = document.getElementById('tabHoverAnimations');

    // The inputs carry min/max attributes, so clamp rather than rejecting the
    // whole save with a blocking alert
    const newCacheSettings = {
      enabled: tabCacheEnabled.checked,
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

    // Apply new settings to all existing tabs
    this.applyPositionIndicatorSettings();

    // Close modal
    this.closeTabSettingsModal();

    this.genomeBrowser?.showNotification?.('Tab settings saved', 'success');
    console.log('Tab settings saved successfully');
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
   * Default values for everything the tab settings modal edits
   */
  getDefaultTabSettings() {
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
   * Reset tab settings to defaults
   */
  resetTabSettings() {
    if (confirm('Are you sure you want to reset all tab settings to their default values?')) {
      const defaults = this.getDefaultTabSettings();

      this.updateCacheSettings(defaults.cacheSettings);
      this.updatePositionIndicatorSettings(defaults.positionIndicatorSettings);
      this.applyPositionIndicatorSettings();

      // Re-populate the modal with default values
      this.openTabSettingsModal();

      this.genomeBrowser?.showNotification?.('Tab settings reset to defaults', 'success');
      console.log('Tab settings reset to defaults');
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
   * Initialize tab position visualization with default visible styling
   */
  initializeTabPositionVisualization(tabElement) {
    const chromosomeTrack = tabElement.querySelector('.chromosome-track');
    const positionIndicator = tabElement.querySelector('.position-indicator');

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
      const tabVisualization = tabElement.querySelector('.tab-position-visualization');
      if (tabVisualization) {
        tabVisualization.style.height = `${this.positionIndicatorSettings.height}px`;
      }

      // Set default tooltip
      chromosomeTrack.title = 'Position indicator will update when genome data is loaded';

      console.log(`Initialized position visualization for tab with settings-based styling`);
    } catch (error) {
      console.error('Error initializing tab position visualization:', error);
    }
  }

  /**
   * Update tab position visualization
   */
  updateTabPositionVisualization(tabId, chromosome, start, end) {
    const tabElement = this.tabs.get(tabId);
    if (!tabElement) return;

    const chromosomeTrack = tabElement.querySelector('.chromosome-track');
    const positionIndicator = tabElement.querySelector('.position-indicator');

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

      // Update tab element data attribute for CSS chromosome colors
      tabElement.setAttribute('data-chromosome', chromosome);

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
      const tabVisualization = tabElement.querySelector('.tab-position-visualization');
      if (tabVisualization) {
        tabVisualization.style.height = `${this.positionIndicatorSettings.height}px`;
      }

      // Apply animation class based on settings
      if (this.positionIndicatorSettings.enableAnimations) {
        tabElement.classList.add('animations-enabled');
      } else {
        tabElement.classList.remove('animations-enabled');
      }

      // Update tooltip
      const range = end - start;
      const tooltipText = `${chromosome}: ${start.toLocaleString()}-${end.toLocaleString()} (${range.toLocaleString()} bp)`;
      chromosomeTrack.title = tooltipText;

      console.log(
        `Updated position visualization for tab ${tabId}: ${chromosome} ${startPercent.toFixed(1)}%-${endPercent.toFixed(1)}% (width: ${displayWidth.toFixed(1)}%)`
      );
    } catch (error) {
      console.error('Error updating tab position visualization:', error);
    }
  }

  /**
   * Save sidebar panel states to tab state
   */
  saveSidebarPanelStates(tabState) {
    if (!tabState.sidebarPanels) {
      tabState.sidebarPanels = {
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
      if (!tabState.sidebarPanels[panelId]) {
        tabState.sidebarPanels[panelId] = { visible: false, content: null };
      }
    });

    // Save gene details panel state
    const genePanel = document.getElementById('geneDetailsSection');
    if (genePanel && tabState.sidebarPanels.geneDetailsSection) {
      const geneState = tabState.sidebarPanels.geneDetailsSection;
      geneState.visible = genePanel.style.display !== 'none';
      geneState.content = null;
      geneState.activeTab = geneState.visible ? genePanel.querySelector('.gene-tab-btn.active')?.dataset.tab : null;
    }

    // Save primer details panel state
    const primerPanel = document.getElementById('primerDetailsSection');
    if (primerPanel && tabState.sidebarPanels.primerDetailsSection) {
      tabState.sidebarPanels.primerDetailsSection.visible = primerPanel.style.display !== 'none';
      if (tabState.sidebarPanels.primerDetailsSection.visible) {
        tabState.sidebarPanels.primerDetailsSection.content = primerPanel.innerHTML;
        // The panel is re-rendered from the primer on restore: saved HTML has no
        // event listeners, so its buttons would be dead.
        tabState.sidebarPanels.primerDetailsSection.primer = this.genomeBrowser.selectedPrimer || null;
      } else {
        tabState.sidebarPanels.primerDetailsSection.primer = null;
      }
    }

    // Save read details panel state
    const readPanel = document.getElementById('readDetailsSection');
    if (readPanel && tabState.sidebarPanels.readDetailsSection) {
      tabState.sidebarPanels.readDetailsSection.visible = readPanel.style.display !== 'none';
      tabState.sidebarPanels.readDetailsSection.content = null;
    }

    // Save variant details panel state
    const variantPanel = document.getElementById('variantDetailsSection');
    if (variantPanel && tabState.sidebarPanels.variantDetailsSection) {
      const variantState = tabState.sidebarPanels.variantDetailsSection;
      variantState.visible = variantPanel.style.display !== 'none';
      const isReadMutation = Boolean(variantPanel.querySelector('.read-mutation-title'));
      variantState.readMutation = variantState.visible && isReadMutation ? this.genomeBrowser.selectedMutation : null;
      variantState.content = variantState.visible && !isReadMutation ? variantPanel.innerHTML : null;
    }

    // Save search results panel state
    const searchPanel = document.getElementById('searchResultsSection');
    if (searchPanel && tabState.sidebarPanels.searchResultsSection) {
      const searchState = tabState.sidebarPanels.searchResultsSection;
      searchState.visible = searchPanel.style.display !== 'none';
      searchState.content = null;
      const navigation = this.genomeBrowser.navigationManager;
      navigation?.saveSearchResultsScroll?.();
      searchState.selectedIndex = navigation?.currentSearchIndex ?? 0;
      searchState.chromosome = navigation?.searchResultsChromosome;
      searchState.scroll = navigation?.searchResultsScroll;
      searchState.inspectionPanel = searchState.visible ? navigation?.searchInspectionPanel : null;
    }

    // Save operons panel visibility. Its entries are kept in tabState.operonsInView
    // (written by TrackRenderer.updateOperonsPanel) and re-rendered on restore,
    // since saved HTML would lose the click-to-navigate listeners.
    const operonsPanel = document.getElementById('operonsSection');
    if (operonsPanel) {
      tabState.sidebarPanels.operonsSection = {
        visible: this.isSidebarSectionShown('operonsSection'),
        content: null,
      };
    }

    // Save bookmarks panel state
    const bookmarksPanel = document.getElementById('bookmarksSection');
    if (bookmarksPanel && tabState.sidebarPanels.bookmarksSection) {
      tabState.sidebarPanels.bookmarksSection.visible = bookmarksPanel.style.display !== 'none';
      tabState.sidebarPanels.bookmarksSection.content = null;
    }

    // Save which sidebar view (Display / Inspect / Explore / Info) the tab was on
    const activeSidebarView = this.genomeBrowser?.uiManager?.getActiveSidebarView?.();
    if (activeSidebarView) {
      tabState.sidebarActiveView = activeSidebarView;
    }

    console.log(`Saved sidebar panel states for tab: ${tabState.id}`);
  }

  /**
   * Restore sidebar panel states from tab state
   */
  restoreSidebarPanelStates(tabState) {
    if (!tabState.sidebarPanels) {
      // Initialize with default state if not present
      tabState.sidebarPanels = {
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
      if (!tabState.sidebarPanels[panelId]) {
        tabState.sidebarPanels[panelId] = { visible: false, content: null };
      }
    });

    // Restore gene details panel
    const genePanel = document.getElementById('geneDetailsSection');
    if (genePanel && tabState.sidebarPanels.geneDetailsSection) {
      const { visible, activeTab } = tabState.sidebarPanels.geneDetailsSection;
      const selectedGene = visible ? tabState.selectedGene : null;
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
    if (primerPanel && tabState.sidebarPanels.primerDetailsSection) {
      const primerState = tabState.sidebarPanels.primerDetailsSection;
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
    if (readPanel && tabState.sidebarPanels.readDetailsSection) {
      const selectedRead = tabState.sidebarPanels.readDetailsSection.visible ? tabState.selectedRead : null;
      if (selectedRead?.read) {
        this.genomeBrowser.populateReadDetails(selectedRead.read, selectedRead.fileInfo);
        readPanel.style.display = 'block';
      } else {
        readPanel.style.display = 'none';
      }
    }

    // Restore variant details panel
    const variantPanel = document.getElementById('variantDetailsSection');
    if (variantPanel && tabState.sidebarPanels.variantDetailsSection) {
      const { visible, content, readMutation } = tabState.sidebarPanels.variantDetailsSection;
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
    if (searchPanel && tabState.sidebarPanels.searchResultsSection) {
      const navigation = this.genomeBrowser.navigationManager;
      const { visible, selectedIndex, chromosome, inspectionPanel } = tabState.sidebarPanels.searchResultsSection;
      const results = Array.isArray(tabState.searchResults) ? tabState.searchResults : [];
      if (visible && results.length > 0 && navigation) {
        navigation.searchResultsChromosome = chromosome || tabState.currentChromosome;
        navigation.renderSearchResultsList(results, tabState.searchQuery, selectedIndex);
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
    if (bookmarksPanel && tabState.sidebarPanels.bookmarksSection) {
      if (tabState.sidebarPanels.bookmarksSection.visible) {
        bookmarksPanel.style.display = 'block';
        this.genomeBrowser?.bookmarkPanelUI?.refresh?.();
      } else {
        bookmarksPanel.style.display = 'none';
      }
    }

    // Restore operons panel: visibility first, then this tab's own entries.
    // Older tab states have no operonsSection entry; leave the panel as it is then.
    const operonsPanel = document.getElementById('operonsSection');
    const operonsState = tabState.sidebarPanels.operonsSection;
    if (operonsPanel && operonsState) {
      operonsPanel.style.display = operonsState.visible ? 'block' : 'none';
    }
    this.genomeBrowser?.trackRenderer?.renderOperonsPanel?.(
      Array.isArray(tabState.operonsInView) ? tabState.operonsInView : []
    );

    // Restore the tab's sidebar view. Tabs saved before views existed keep the current one.
    if (tabState.sidebarActiveView) {
      this.genomeBrowser?.uiManager?.setActiveSidebarView?.(tabState.sidebarActiveView, { persist: false });
    }

    // Update sidebar visibility based on panel states
    this.updateSidebarVisibilityForTab(tabState);
    const navigation = this.genomeBrowser.navigationManager;
    if (navigation) {
      navigation.searchResultsScroll = tabState.sidebarPanels.searchResultsSection.scroll ?? null;
      if (this.genomeBrowser.uiManager?.getActiveSidebarView?.() === 'explore') {
        navigation.restoreSearchResultsScroll?.();
      }
    }

    console.log(`Restored sidebar panel states for tab: ${tabState.id}`);
  }

  /**
   * Update sidebar visibility based on current tab's panel states
   */
  updateSidebarVisibilityForTab(tabState) {
    if (!tabState.sidebarPanels) return;

    // The operons panel is a standing section (open by default), not a details
    // panel; counting it would force a manually collapsed sidebar open on every switch.
    const hasVisiblePanels = Object.entries(tabState.sidebarPanels).some(
      ([panelId, panel]) => panelId !== 'operonsSection' && panel?.visible && document.getElementById(panelId)
    );

    if (hasVisiblePanels) {
      // Show sidebar if any panels are visible
      this.genomeBrowser.uiManager.showSidebarIfHidden();
    } else {
      // Hide sidebar if no panels are visible
      this.genomeBrowser.uiManager.checkAndHideSidebarIfAllPanelsClosed();
    }
  }

  /**
   * Store the "Operons in View" entries on the active tab
   */
  setCurrentTabOperonsInView(entries) {
    if (!this.activeTabId) return;
    const tabState = this.tabStates.get(this.activeTabId);
    if (!tabState) return;
    tabState.operonsInView = Array.isArray(entries) ? entries.map(entry => ({ ...entry })) : [];
  }

  getActiveTabOperonsInView() {
    const tabState = this.activeTabId ? this.tabStates.get(this.activeTabId) : null;
    return Array.isArray(tabState?.operonsInView) ? tabState.operonsInView.map(entry => ({ ...entry })) : [];
  }

  isSidebarSectionShown(panelId) {
    const panel = typeof document !== 'undefined' ? document.getElementById(panelId) : null;
    return Boolean(panel) && panel.style.display !== 'none';
  }

  /**
   * Update current tab sidebar panel state when a panel is shown/hidden
   */
  updateCurrentTabSidebarPanel(panelId, visible, content = null) {
    if (!this.activeTabId) return;

    const tabState = this.tabStates.get(this.activeTabId);
    if (!tabState) return;

    if (!tabState.sidebarPanels) {
      tabState.sidebarPanels = {
        geneDetailsSection: { visible: false, content: null },
        primerDetailsSection: { visible: false, content: null },
        readDetailsSection: { visible: false, content: null },
        variantDetailsSection: { visible: false, content: null },
        searchResultsSection: { visible: false, content: null },
        bookmarksSection: { visible: false, content: null },
      };
    }

    // Ensure the specific panel exists before trying to update it
    if (!tabState.sidebarPanels[panelId]) {
      tabState.sidebarPanels[panelId] = { visible: false, content: null };
    }

    tabState.sidebarPanels[panelId].visible = visible;
    if (visible && content) {
      tabState.sidebarPanels[panelId].content = content;
    }

    console.log(`Updated sidebar panel ${panelId} for tab ${this.activeTabId}: visible=${visible}`);
  }

  /**
   * Update all tab position visualizations
   */
  updateAllTabVisualizations() {
    this.tabStates.forEach((tabState, tabId) => {
      if (tabState.currentChromosome && tabState.currentPosition) {
        this.updateTabPositionVisualization(
          tabId,
          tabState.currentChromosome,
          tabState.currentPosition.start + 1,
          tabState.currentPosition.end
        );
      }
    });
  }

  /**
   * Force visibility of all position indicators (for debugging and fixing display issues)
   */
  forcePositionIndicatorVisibility() {
    this.tabs.forEach((tabElement, tabId) => {
      const positionIndicator = tabElement.querySelector('.position-indicator');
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

        console.log(`Forced visibility for position indicator in tab ${tabId}`);
      }
    });
  }

  /**
   * Cleanup resources
   */
  dispose() {
    // Clean up all tab states and cache
    this.tabStates.clear();
    this.tabs.clear();
    this.clearAllCache();
    this.stopCacheStatsPolling();

    // Remove event listeners
    document.removeEventListener('keydown', this.handleKeydown);

    console.log('TabManager disposed');
  }
}

// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
  module.exports = TabManager;
}

// Global debugging function for position indicators
window.debugPositionIndicators = function () {
  console.log('=== Position Indicators Debug ===');

  const tabs = document.querySelectorAll('.genome-tab');
  tabs.forEach((tab, index) => {
    const tabId = tab.dataset.tabId;
    const positionIndicator = tab.querySelector('.position-indicator');
    const chromosomeTrack = tab.querySelector('.chromosome-track');

    console.log(`Tab ${index + 1} (${tabId}):`);
    console.log('  Tab element:', tab);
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
  if (window.genomeBrowser && window.genomeBrowser.tabManager) {
    window.genomeBrowser.tabManager.forcePositionIndicatorVisibility();
  } else {
    console.warn('TabManager not available');
  }
};

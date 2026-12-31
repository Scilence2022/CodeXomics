/**
 * General Settings Manager
 * Handles all general application settings and preferences
 */
class GeneralSettingsManager {
  /**
   * localStorage keys that hold settings or user data. "Clear Cache" must
   * leave them alone.
   */
  static PROTECTED_STORAGE_KEYS = Object.freeze([
    'llmConfiguration',
    'localCustomConfigs',
    'uiPreferences',
    'appSettings',
    'generalSettings',
    'chatboxSettings',
    'marketplaceSettings',
    'preferences',
    'blast-config',
    'blast_custom_databases',
    'genomeBrowser_literatureSettings',
    'bannerCollapsed',
    '_appIconStyleHint',
    '_uiStyleHint',
    '_dataCanvasHint',
    '_uiAccentHint',
  ]);

  static PROTECTED_STORAGE_PREFIXES = Object.freeze(['chatHistory', 'trackSettings_']);

  constructor(configManager) {
    this.configManager = configManager;
    this.currentTab = 'appearance';
    this.isInitialized = false;

    // Default settings
    this.defaultSettings = {
      // Appearance
      themeMode: 'light',
      uiStyle: 'midnight',
      dataCanvas: 'auto',
      accentColor: null,
      fontSize: 'medium',
      fontFamily: 'system',
      sequenceFont: 'monaco',
      compactMode: false,
      genomeToolbarIconsOnly: false,
      genomeToolbarLayout: {},
      iconStyle: null,
      showWelcomeScreen: true,
      minLineSpacing: 12, // Minimum line spacing for sequence display

      // Performance
      maxGenesDisplay: 1000,
      trackHeight: 'normal',
      enableAnimations: true,
      enableFileCache: true,
      cacheSize: 500,
      enableGlobalDragging: true, // Move every track with the mouse during a drag (off: only the grabbed track); not used by a live drag
      dragUpdateGeneFeatures: false, // Live-render the newly exposed region (genes, reads, GC, ...) while dragging; off by default for performance
      dragRealtimeSequenceUpdate: false, // Redraw the bottom sequence panel during a drag (off: once on release); works with either drag mode

      // Wheel Zoom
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

      // Features
      enableGCContent: true,
      enableProteinTranslation: true,
      enableOperonPrediction: true,
      enableSyntaxHighlighting: true,
      enableAutoSave: true,
      autoSaveInterval: 300,
      enableNotifications: true,
      enableKeyboardShortcuts: true,

      // Export/Import
      defaultExportFormat: 'fasta',
      includeMetadata: true,
      compressionLevel: 'medium',
      autoBackup: true,
      backupInterval: 24,
      maxBackups: 10,

      // External Tools
      deepGeneResearchUrl: 'http://43.196.74.134:3000/',
      chopchopUrl: 'https://chopchop.cbu.uib.no/',
      progenFixerUrl: 'https://progenfixer.biodesign.ac.cn',

      // Security
      securityProfile: 'balanced',
      disableAiSecurityRestrictions: false,
      warnBeforeAiFileWrites: true,
      warnBeforeInternetDownloads: true,
      showSecurityNotifications: true,
      enablePluginSecurityValidation: false,
      enablePluginSandboxMode: true,
      blockUntrustedPluginSources: true,
    };
    this.settings = { ...this.defaultSettings };
  }

  /**
   * Initialize the settings manager
   */
  async init() {
    if (this.isInitialized) return;

    try {
      // Wait for ConfigManager to finish loading before reading settings
      if (this.configManager?.waitForInit) {
        await this.configManager.waitForInit();
      }

      // Initialize UI elements and event handlers
      this.initializeUI();

      await this.loadSettings();
      this.applySettings();
      this.isInitialized = true;
      console.log('✅ [GeneralSettings] GeneralSettingsManager initialized');
    } catch (error) {
      console.error('❌ [GeneralSettings] Failed to initialize GeneralSettingsManager:', error);
      // Even if initialization fails, mark as initialized to prevent repeated errors
      this.isInitialized = true;
    }
  }

  /**
   * Initialize UI elements and event handlers
   */
  initializeUI() {
    // Setup event listeners
    this.setupEventListeners();

    console.log('✅ [GeneralSettings] UI initialized');
  }

  /**
   * Initialize tabs when the panel is opened.
   *
   * Opens `tabName` when given, otherwise the tab the Settings window asked for
   * (`pendingTab`), otherwise Appearance. Loading settings is asynchronous, so a
   * caller that wants a specific tab must route it through here rather than
   * switching first and being overridden when the load finishes.
   */
  initializeTabs(tabName = null) {
    const requested = tabName || this.pendingTab || 'appearance';
    this.pendingTab = null;

    const initializeTabsWithRetry = (attempts = 0, maxAttempts = 5) => {
      const buttonFor = name =>
        document.querySelector(`#generalSettingsModal .llm-provider-tabs .tab-button[data-tab="${name}"]`);
      const target = buttonFor(requested) ? requested : 'appearance';

      if (buttonFor(target) && document.getElementById(`${target}-tab`)) {
        // Rebind first: setupTabHandlers() replaces the buttons with clones.
        this.setupTabHandlers();
        this.switchTab(target);
        return true;
      }

      if (attempts < maxAttempts) {
        setTimeout(() => initializeTabsWithRetry(attempts + 1, maxAttempts), (attempts + 1) * 100);
      } else {
        console.error('❌ [GeneralSettings] Failed to initialize tabs after all attempts');
      }
      return false;
    };

    return initializeTabsWithRetry();
  }

  /**
   * Setup event listeners for the modal and form elements
   */
  setupEventListeners() {
    // Setup modal and tab handlers
    this.setupModalHandlers();
    // Note: setupTabHandlers is now called from initializeTabs after elements are confirmed to exist

    if (document.getElementById('genomeToolbar')) {
      this.toolbar = new window.GenomeToolbar(this);
      window.addEventListener('app-icons-changed', event => {
        const style = window.GenomeToolbar.normalizeIconStyle(event.detail);
        this.settings.iconStyle = style;
        this.configManager?.rememberIconStyle?.(style);
        this.toolbar.apply(false);
      });
    }

    // Language change handler
    const languageSelect = document.getElementById('languageSelect');
    if (languageSelect) {
      const syncLanguage = () => {
        const language = window.i18nManager?.getCurrentLanguage();
        if (language) languageSelect.value = language;
        const languageInfo = document.getElementById('languageInfo');
        if (languageInfo && language) languageInfo.textContent = language;
        this.updateGenomeToolbarLanguage();
        this.toolbar?.render();
        if (document.getElementById('about-tab')?.classList.contains('active')) this.updateSystemInfo();
      };
      window.addEventListener('app-language-changed', syncLanguage);
      syncLanguage();
      languageSelect.addEventListener('change', async () => {
        const i18n = window.i18nManager;
        languageSelect.disabled = true;
        try {
          await i18n.changeLanguage(languageSelect.value);
        } catch (error) {
          console.error('Could not change the interface language:', error);
          this.showNotification(
            i18n?.t('settings:language.saveFailed', { defaultValue: 'Could not save the interface language.' }) ||
              'Could not save the interface language.',
            'error'
          );
        } finally {
          syncLanguage();
          languageSelect.disabled = false;
        }
      });
    }

    window.addEventListener('uiStyleChanged', event => {
      Object.assign(this.settings, event.detail);
      this.updateAppearanceControls();
    });
    window.addEventListener('uiThemesChanged', () => {
      this.renderPluginThemeCards();
    });

    const saveAppearance = promise =>
      promise?.catch(error => {
        console.error('[GeneralSettings] Could not save appearance:', error);
        this.showNotification(window.i18nManager?.t('settings:saveFailed') || 'Failed to save settings.', 'error');
      });
    this._saveAppearance = saveAppearance;
    document.getElementById('dataCanvas')?.addEventListener('change', async event => {
      const manager = window.themeManager;
      if (!manager) return;
      await saveAppearance(manager.setAppearance({ ...manager.appearance, dataCanvas: event.target.value }));
      this.updateAppearanceControls();
    });
    document.querySelectorAll('.style-preset-card[data-style]').forEach(card => {
      card.addEventListener('click', () => saveAppearance(window.themeManager?.switchStyle(card.dataset.style)));
    });
    this.renderPluginThemeCards();

    // Font settings
    const fontSizeSelect = document.getElementById('fontSize');
    if (fontSizeSelect) {
      fontSizeSelect.addEventListener('change', e => {
        this.updateSetting('fontSize', e.target.value);
        this.applyFontSize(e.target.value);
      });
    }

    const fontFamilySelect = document.getElementById('fontFamily');
    if (fontFamilySelect) {
      fontFamilySelect.addEventListener('change', e => {
        this.updateSetting('fontFamily', e.target.value);
        this.applyFontFamily(e.target.value);
      });
    }

    const sequenceFontSelect = document.getElementById('sequenceFont');
    if (sequenceFontSelect) {
      sequenceFontSelect.addEventListener('change', e => {
        this.updateSetting('sequenceFont', e.target.value);
        this.applySequenceFont(e.target.value);
      });
    }

    // Layout settings
    document.getElementById('genomeToolbarIconsOnly')?.addEventListener('change', e => {
      this.setGenomeToolbarIconsOnly(e.target.checked);
    });
    document.getElementById('toggleGenomeToolbarDisplay')?.addEventListener('click', () => {
      this.setGenomeToolbarIconsOnly(this.settings.genomeToolbarIconsOnly !== true);
    });

    const compactModeCheckbox = document.getElementById('compactMode');
    if (compactModeCheckbox) {
      compactModeCheckbox.addEventListener('change', e => {
        this.updateSetting('compactMode', e.target.checked);
        this.applyCompactMode(e.target.checked);
      });
    }

    const showWelcomeCheckbox = document.getElementById('showWelcomeScreen');
    if (showWelcomeCheckbox) {
      showWelcomeCheckbox.addEventListener('change', e => {
        this.updateSetting('showWelcomeScreen', e.target.checked);
        this.syncInterface();
      });
    }

    // Performance settings
    for (const id of ['maxGenesDisplay', 'cacheSize', 'wheelZoomMinRange', 'wheelZoomMaxRange', 'minLineSpacing']) {
      const input = document.getElementById(id);
      input?.addEventListener('change', () => {
        const value = input.valueAsNumber;
        if (
          !Number.isInteger(value) ||
          !input.validity.valid ||
          (id === 'wheelZoomMinRange' && value > this.settings.wheelZoomMaxRange) ||
          (id === 'wheelZoomMaxRange' && value < this.settings.wheelZoomMinRange)
        ) {
          input.value = this.settings[id];
          this.showNotification(
            window.i18nManager?.t('settings:navigation.invalidRange') || 'Check the allowed range.',
            'warning'
          );
          return;
        }
        this.updateSetting(id, value);
        if (id === 'minLineSpacing') this.applyMinLineSpacing(value);
        else this.applyFeatureSetting(id, value);
      });
    }

    const trackHeightSelect = document.getElementById('trackHeight');
    if (trackHeightSelect) {
      trackHeightSelect.addEventListener('change', e => {
        this.updateSetting('trackHeight', e.target.value);
        this.applyTrackHeight(e.target.value);
      });
    }

    // Wheel zoom settings
    const wheelZoomSensitivityInput = document.getElementById('wheelZoomSensitivity');
    if (wheelZoomSensitivityInput) {
      wheelZoomSensitivityInput.addEventListener('input', e => {
        const value = parseFloat(e.target.value);
        this.updateSetting('wheelZoomSensitivity', value);
        this.applyFeatureSetting('wheelZoomSensitivity', value);

        // Update display value
        const displayElement = document.getElementById('wheelZoomSensitivityValue');
        if (displayElement) {
          displayElement.textContent = value;
        }
      });
    }

    // Security settings
    const securityProfileSelect = document.getElementById('securityProfile');
    if (securityProfileSelect) {
      securityProfileSelect.addEventListener('change', e => {
        this.updateSetting('securityProfile', e.target.value);
        this.applySecuritySettings();
      });
    }

    const securityCheckboxes = [
      'disableAiSecurityRestrictions',
      'warnBeforeAiFileWrites',
      'warnBeforeInternetDownloads',
      'showSecurityNotifications',
      'enablePluginSecurityValidation',
      'enablePluginSandboxMode',
      'blockUntrustedPluginSources',
    ];

    securityCheckboxes.forEach(id => {
      const checkbox = document.getElementById(id);
      if (checkbox) {
        checkbox.addEventListener('change', e => {
          this.updateSetting(id, e.target.checked);
          this.applySecuritySettings();
        });
      }
    });

    // Feature toggles
    const featureCheckboxes = [
      'enableGCContent',
      'enableProteinTranslation',
      'enableOperonPrediction',
      'enableSyntaxHighlighting',
      'enableAutoSave',
      'enableNotifications',
      'enableKeyboardShortcuts',
      'enableAnimations',
      'enableFileCache',
      'enableGlobalDragging',
      'dragUpdateGeneFeatures',
      'dragRealtimeSequenceUpdate',
      'enableWheelZoom',
      'wheelZoomToCursor',
      'enableLLMIntegration',
      'enableContextualSuggestions',
      'invertWheelZoom',
      'wheelZoomModifier',
      'wheelZoomFeedback',
    ];

    featureCheckboxes.forEach(id => {
      const checkbox = document.getElementById(id);
      if (checkbox) {
        checkbox.addEventListener('change', e => {
          this.updateSetting(id, e.target.checked);
          this.applyFeatureSetting(id, e.target.checked);
        });
      }
    });

    // Clear cache button
    const clearCacheBtn = document.getElementById('clearCacheBtn');
    if (clearCacheBtn) {
      clearCacheBtn.addEventListener('click', () => {
        this.clearCache();
      });
    }

    // About > Documentation & Support links open in the system browser
    document.querySelectorAll('#about-tab [data-external-url]').forEach(button => {
      button.addEventListener('click', async () => {
        const url = button.dataset.externalUrl;
        if (!/^https:\/\//.test(url)) return;
        try {
          await window.require?.('electron')?.shell?.openExternal(url);
        } catch (error) {
          console.error('Could not open link:', error);
        }
      });
    });

    // Export settings
    const exportSettingsBtn = document.getElementById('exportSettingsBtn');
    if (exportSettingsBtn) {
      exportSettingsBtn.addEventListener('click', () => {
        this.exportSettings();
      });
    }

    // Import settings
    const importSettingsBtn = document.getElementById('importSettingsBtn');
    if (importSettingsBtn) {
      importSettingsBtn.addEventListener('click', () => {
        this.importSettings();
      });
    }

    // Reset all settings
    const resetAllBtn = document.getElementById('resetAllSettingsBtn');
    if (resetAllBtn) {
      resetAllBtn.addEventListener('click', () => {
        this.resetAllSettings();
      });
    }

    // Handle clicks on the button and its icon.
    document.addEventListener('click', e => {
      if (e.target.closest?.('#saveGeneralSettings')) {
        e.preventDefault();
        console.log('🔄 [GeneralSettings] Save Settings button clicked');
        this.saveAllSettings();
      }
    });

    // Modal close handlers and other form elements are handled in setupModalHandlers
  }

  /**
   * Register with the renderer's drag/resize managers once they are ready.
   */
  registerModalBehavior(modal = document.getElementById('generalSettingsModal')) {
    const view = modal?.ownerDocument.defaultView;
    if (!view) return;

    const register = () => {
      // Do not let a delayed startup callback act on a replaced modal.
      if (!modal.isConnected) return;
      const dragManager = view.modalDragManager;
      const resizeManager = view.resizableModalManager;

      if (dragManager && resizeManager) {
        dragManager.makeDraggable('#generalSettingsModal');
        resizeManager.makeResizable('#generalSettingsModal');
      }
    };

    if (view.modalDragManager && view.resizableModalManager) {
      register();
    } else {
      return view.modalManagersReady?.then(register);
    }
  }

  /**
   * Setup modal event handlers
   */
  setupModalHandlers() {
    const modal = document.getElementById('generalSettingsModal');
    if (!modal) {
      console.warn('❌ [GeneralSettings] General Settings Modal not found during initialization');
      return;
    }

    // Initialize draggable and resizable using centralized managers
    this.registerModalBehavior(modal);

    // Reset position button: re-center the modal and restore its default size
    const resetPositionBtn = modal.querySelector('.reset-position-btn');
    if (resetPositionBtn) {
      resetPositionBtn.addEventListener('click', () => {
        window.modalDragManager?.resetPosition('#generalSettingsModal');
        window.resizableModalManager?.resetSize('#generalSettingsModal');
      });
    }

    // Modal close handlers
    modal.querySelectorAll('.modal-close').forEach(btn => {
      btn.addEventListener('click', () => {
        modal.classList.remove('show');
      });
    });

    // Close only on close button click, not background
    modal.addEventListener('click', e => {
      if (e.target.classList.contains('modal-close')) {
        modal.classList.remove('show');
      }
    });
  }

  /**
   * Setup tab switching handlers
   */
  setupTabHandlers() {
    console.log('🔄 [GeneralSettings] Setting up tab handlers');

    const tabButtons = document.querySelectorAll('#generalSettingsModal .llm-provider-tabs .tab-button');
    console.log(`🔍 [GeneralSettings] Found ${tabButtons.length} tab buttons to bind events to`);

    if (tabButtons.length === 0) {
      console.error('❌ [GeneralSettings] No tab buttons found for event binding');
      return;
    }

    tabButtons.forEach((btn, index) => {
      // Remove any existing event listeners to prevent duplicates
      const newBtn = btn.cloneNode(true);
      btn.parentNode.replaceChild(newBtn, btn);

      newBtn.addEventListener('click', e => {
        e.preventDefault();
        e.stopPropagation();

        const tabName = newBtn.dataset.tab;
        console.log(`🔄 [GeneralSettings] Tab button clicked: ${tabName}`);

        if (tabName) {
          this.switchTab(tabName);
        } else {
          console.error('❌ [GeneralSettings] Tab button has no data-tab attribute');
        }
      });

      console.log(`✅ [GeneralSettings] Event listener bound to tab button ${index + 1}: ${newBtn.dataset.tab}`);
    });

    console.log('✅ [GeneralSettings] Tab handlers setup completed');
  }

  /**
   * Switch between settings tabs
   */
  switchTab(tabName) {
    try {
      console.log(`🔄 [GeneralSettings] Switching to tab: ${tabName}`);

      if (!tabName) {
        console.error('❌ [GeneralSettings] No tab name provided for switching');
        return;
      }

      // Update tab buttons
      const tabButtons = document.querySelectorAll('#generalSettingsModal .llm-provider-tabs .tab-button');
      console.log(`🔍 [GeneralSettings] Found ${tabButtons.length} tab buttons to update`);

      tabButtons.forEach(btn => {
        const isActive = btn.dataset.tab === tabName;
        btn.classList.toggle('active', isActive);
        console.log(`🔄 [GeneralSettings] Tab button ${btn.dataset.tab}: ${isActive ? 'activated' : 'deactivated'}`);
      });

      // Update tab content
      const tabContents = document.querySelectorAll('#generalSettingsModal .tab-content');
      console.log(`🔍 [GeneralSettings] Found ${tabContents.length} tab contents to update`);

      const targetContentId = `${tabName}-tab`;
      tabContents.forEach(content => {
        const isActive = content.id === targetContentId;
        content.classList.toggle('active', isActive);
        console.log(`🔄 [GeneralSettings] Tab content ${content.id}: ${isActive ? 'activated' : 'deactivated'}`);
      });

      this.currentTab = tabName;
      if (tabName === 'about') this.updateSystemInfo();
      console.log(`✅ [GeneralSettings] Successfully switched to tab: ${tabName}`);

      // Verify the switch worked
      const activeButton = document.querySelector('#generalSettingsModal .llm-provider-tabs .tab-button.active');
      const activeContent = document.querySelector('#generalSettingsModal .tab-content.active');

      console.log(`🔍 [GeneralSettings] Verification - Active button: ${activeButton?.dataset.tab}`);
      console.log(`🔍 [GeneralSettings] Verification - Active content: ${activeContent?.id}`);
    } catch (error) {
      console.error(`❌ [GeneralSettings] Error switching tabs:`, error);
      console.error(`❌ [GeneralSettings] Error stack:`, error.stack);
    }
  }

  /**
   * Load settings from configuration
   */
  async loadSettings() {
    if (!this.configManager) return;

    try {
      const settings = this.configManager.get('generalSettings', {});

      // Merge with defaults
      this.settings = { ...this.defaultSettings, ...settings };
      this.settings.themeMode = 'light';

      // Update UI elements
      this.updateUIFromSettings();
    } catch (error) {
      console.error('Failed to load general settings:', error);
      this.settings = { ...this.defaultSettings };
    }
  }

  /**
   * Update UI elements based on current settings
   */
  updateUIFromSettings() {
    this.updateAppearanceControls();

    // Font settings
    const fontSizeSelect = document.getElementById('fontSize');
    if (fontSizeSelect) fontSizeSelect.value = this.settings.fontSize;

    const fontFamilySelect = document.getElementById('fontFamily');
    if (fontFamilySelect) fontFamilySelect.value = this.settings.fontFamily;

    const sequenceFontSelect = document.getElementById('sequenceFont');
    if (sequenceFontSelect) sequenceFontSelect.value = this.settings.sequenceFont;

    // Layout settings
    this.applyGenomeToolbarIconsOnly(this.settings.genomeToolbarIconsOnly);
    this.toolbar?.apply();
    const compactModeCheckbox = document.getElementById('compactMode');
    if (compactModeCheckbox) compactModeCheckbox.checked = this.settings.compactMode;

    const showWelcomeCheckbox = document.getElementById('showWelcomeScreen');
    if (showWelcomeCheckbox) showWelcomeCheckbox.checked = this.settings.showWelcomeScreen;

    // Minimum line spacing
    const minLineSpacingInput = document.getElementById('minLineSpacing');
    if (minLineSpacingInput) minLineSpacingInput.value = this.settings.minLineSpacing;

    // Performance settings
    const maxGenesInput = document.getElementById('maxGenesDisplay');
    if (maxGenesInput) maxGenesInput.value = this.settings.maxGenesDisplay;

    const trackHeightSelect = document.getElementById('trackHeight');
    if (trackHeightSelect) trackHeightSelect.value = this.settings.trackHeight;

    const cacheSizeInput = document.getElementById('cacheSize');
    if (cacheSizeInput) cacheSizeInput.value = this.settings.cacheSize;

    // Wheel zoom settings
    const wheelZoomSensitivityInput = document.getElementById('wheelZoomSensitivity');
    if (wheelZoomSensitivityInput) {
      wheelZoomSensitivityInput.value = this.settings.wheelZoomSensitivity;
      // Update display value
      const displayElement = document.getElementById('wheelZoomSensitivityValue');
      if (displayElement) {
        displayElement.textContent = this.settings.wheelZoomSensitivity;
      }
    }

    const wheelZoomMinRangeInput = document.getElementById('wheelZoomMinRange');
    if (wheelZoomMinRangeInput) wheelZoomMinRangeInput.value = this.settings.wheelZoomMinRange;

    const wheelZoomMaxRangeInput = document.getElementById('wheelZoomMaxRange');
    if (wheelZoomMaxRangeInput) wheelZoomMaxRangeInput.value = this.settings.wheelZoomMaxRange;

    // Feature toggles
    const featureCheckboxes = [
      'enableGCContent',
      'enableProteinTranslation',
      'enableOperonPrediction',
      'enableSyntaxHighlighting',
      'enableAutoSave',
      'enableNotifications',
      'enableKeyboardShortcuts',
      'enableAnimations',
      'enableFileCache',
      'enableGlobalDragging',
      'dragUpdateGeneFeatures',
      'dragRealtimeSequenceUpdate',
      'enableWheelZoom',
      'wheelZoomToCursor',
      'enableLLMIntegration',
      'enableContextualSuggestions',
      'invertWheelZoom',
      'wheelZoomModifier',
      'wheelZoomFeedback',
    ];

    featureCheckboxes.forEach(id => {
      const checkbox = document.getElementById(id);
      if (checkbox) checkbox.checked = this.settings[id];
    });
    this.syncDragSettingControls(this.settings.dragUpdateGeneFeatures === true);

    // Security settings
    const securityProfileSelect = document.getElementById('securityProfile');
    if (securityProfileSelect) securityProfileSelect.value = this.settings.securityProfile || 'balanced';

    const securityCheckboxes = [
      'disableAiSecurityRestrictions',
      'warnBeforeAiFileWrites',
      'warnBeforeInternetDownloads',
      'showSecurityNotifications',
      'enablePluginSecurityValidation',
      'enablePluginSandboxMode',
      'blockUntrustedPluginSources',
    ];

    securityCheckboxes.forEach(id => {
      const checkbox = document.getElementById(id);
      if (checkbox) {
        checkbox.checked = typeof this.settings[id] === 'boolean' ? this.settings[id] : this.defaultSettings[id];
      }
    });
  }

  /**
   * Update a specific setting
   */
  async persistSettings() {
    const result = await this.configManager.saveConfig();
    if (result?.success === false) throw new Error('Settings could not be saved');
  }

  async updateSetting(key, value) {
    if (key === 'themeMode') {
      value = 'light';
    }
    this.settings[key] = value;

    if (this.configManager) {
      try {
        await this.configManager.set(`generalSettings.${key}`, value);
        await this.persistSettings();
      } catch (error) {
        console.error(`Failed to save setting ${key}:`, error);
        this.showNotification(window.i18nManager?.t('settings:saveFailed') || 'Failed to save settings.', 'error');
      }
    }
  }

  async saveAllSettings() {
    try {
      // Apply all current settings
      this.applySettings();

      // Save to config manager
      if (this.configManager) {
        await this.configManager.set('generalSettings', this.getSettings());
        await this.persistSettings();
      }

      // Close modal
      const modal = document.getElementById('generalSettingsModal');
      if (modal) {
        modal.classList.remove('show');
      }

      // Show success notification
      window.genomeBrowser?.activityLog?.record('settings', 'success', { action: 'general' });
      this.showNotification(window.i18nManager?.t('settings:saveSuccess') || 'Settings saved successfully!', 'success');

      console.log('✅ [GeneralSettings] All settings saved successfully');
    } catch (error) {
      window.genomeBrowser?.activityLog?.record('settings', 'failed', { action: 'general' });
      console.error('❌ [GeneralSettings] Failed to save settings:', error);
      this.showNotification(
        window.i18nManager?.t('settings:saveFailed') || 'Failed to save settings. Please try again.',
        'error'
      );
    }
  }

  /**
   * Apply all settings to the application
   */
  syncInterface() {
    document.body.classList.toggle('hide-genome-welcome', !this.settings.showWelcomeScreen);
    document.body.classList.toggle('hide-chat-examples', !this.settings.enableContextualSuggestions);
  }

  syncWheelZoom() {
    const s = this.settings;
    window.genomeBrowser?.navigationManager?.configureWheelZoom?.({
      enabled: s.enableWheelZoom,
      sensitivity: s.wheelZoomSensitivity,
      zoomToCursor: s.wheelZoomToCursor,
      minRange: s.wheelZoomMinRange,
      maxRange: s.wheelZoomMaxRange,
      inverted: s.invertWheelZoom,
      requireModifier: s.wheelZoomModifier,
      feedback: s.wheelZoomFeedback,
    });
    document.querySelectorAll('#navigation-tab input:not(#enableWheelZoom)').forEach(input => {
      input.disabled = !s.enableWheelZoom;
    });
  }

  async configureFileCache(clear = false) {
    const input = document.getElementById('cacheSize');
    if (input) input.disabled = !this.settings.enableFileCache;
    try {
      await window.ipcRenderer?.invoke?.(
        'configure-genome-cache',
        this.settings.enableFileCache ? this.settings.cacheSize : 0,
        clear
      );
    } catch (error) {
      if (clear) throw error;
      console.error('Failed to configure genome cache', error);
    }
  }

  refreshGenome() {
    const browser = window.genomeBrowser;
    browser?.sequenceUtils?.syncSequenceHeaderToggleButtons?.();
    const chr = browser?.currentChromosome;
    if (!chr || !browser.currentSequence?.[chr]) return;
    browser.sequenceUtils?.clearRenderCache?.();
    browser
      .displayGenomeView?.(chr, browser.currentSequence[chr])
      ?.catch(error => console.error('Refresh failed', error));
  }

  applySettings() {
    this.syncInterface();
    this.syncWheelZoom();
    this.configureFileCache();
    this.applyFontSize(this.settings.fontSize);
    this.applyFontFamily(this.settings.fontFamily);
    this.applySequenceFont(this.settings.sequenceFont);
    this.applyCompactMode(this.settings.compactMode);
    this.applyGenomeToolbarIconsOnly(this.settings.genomeToolbarIconsOnly);
    this.toolbar?.apply();
    this.applyTrackHeight(this.settings.trackHeight);
    this.applyAnimations(this.settings.enableAnimations);
    this.applyMinLineSpacing(this.settings.minLineSpacing);
    this.applySecuritySettings();

    // Apply feature settings
    this.applyFeatureSetting('enableGlobalDragging', this.settings.enableGlobalDragging);
    this.applyFeatureSetting('dragUpdateGeneFeatures', this.settings.dragUpdateGeneFeatures);
    this.applyFeatureSetting('dragRealtimeSequenceUpdate', this.settings.dragRealtimeSequenceUpdate);
    if (this.isInitialized) this.refreshGenome();
  }

  renderPluginThemeCards() {
    const container = document.getElementById('stylePresetCards');
    if (!container) return;
    container.querySelectorAll('.style-preset-card[data-theme-source="plugin"]').forEach(card => card.remove());

    const ThemeManagerClass =
      (typeof window !== 'undefined' && window.ThemeManager) || globalThis.ThemeManager || null;
    const pluginPresets = ThemeManagerClass?.pluginPresets;
    if (!pluginPresets || !pluginPresets.size) {
      this.updateAppearanceControls();
      return;
    }

    for (const preset of pluginPresets.values()) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'style-preset-card';
      card.dataset.style = preset.id;
      card.dataset.themeSource = 'plugin';
      card.setAttribute('aria-pressed', 'false');

      const swatch = document.createElement('span');
      swatch.className = 'style-preview-swatch';
      const icon = document.createElement('i');
      icon.className = `fas ${preset.icon || 'fa-palette'}`;
      icon.setAttribute('aria-hidden', 'true');
      swatch.appendChild(icon);

      const info = document.createElement('span');
      info.className = 'style-preset-info';
      const name = document.createElement('span');
      name.className = 'style-preset-name';
      name.textContent = preset.name;
      const badge = document.createElement('span');
      badge.className = 'style-preset-badge';
      badge.textContent = 'Plugin';
      name.appendChild(badge);

      const desc = document.createElement('span');
      desc.className = 'style-preset-desc';
      desc.textContent = preset.description || preset.pluginName || preset.pluginId;

      info.append(name, desc);
      card.append(swatch, info);
      ThemeManagerClass.applyCardPreview?.(card, preset.variables);

      card.addEventListener('click', () => {
        const promise = window.themeManager?.switchStyle(card.dataset.style);
        if (this._saveAppearance) this._saveAppearance(promise);
      });
      container.appendChild(card);
    }
    this.updateAppearanceControls();
  }

  updateAppearanceControls() {
    const canvas = document.getElementById('dataCanvas');
    if (canvas) canvas.value = this.settings.dataCanvas || 'auto';
    const styleName = this.settings.uiStyle;
    document.querySelectorAll('.style-preset-card[data-style]').forEach(card => {
      const selected = card.dataset.style === styleName;
      card.classList.toggle('active', selected);
      card.setAttribute('aria-pressed', String(selected));
    });
  }

  /**
   * Apply font size setting
   */
  applyFontSize(size) {
    const body = document.body;
    body.classList.remove('font-small', 'font-medium', 'font-large', 'font-extra-large');
    body.classList.add(`font-${size}`);
  }

  /**
   * Apply font family setting
   */
  applyFontFamily(family) {
    let fontStack;
    switch (family) {
      case 'inter':
        fontStack = "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
        break;
      case 'roboto':
        fontStack = "'Roboto', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
        break;
      case 'open-sans':
        fontStack = "'Open Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
        break;
      default:
        fontStack = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
    }
    document.documentElement.style.setProperty('--font-family', fontStack);
  }

  /**
   * Apply sequence font setting
   */
  applySequenceFont(font) {
    let fontStack;
    switch (font) {
      case 'monaco':
        fontStack = "'Monaco', 'Menlo', 'Ubuntu Mono', monospace";
        break;
      case 'menlo':
        fontStack = "'Menlo', 'Monaco', 'Ubuntu Mono', monospace";
        break;
      case 'consolas':
        fontStack = "'Consolas', 'Monaco', 'Menlo', monospace";
        break;
      default:
        fontStack = "'Courier New', 'Monaco', 'Menlo', monospace";
    }
    document.documentElement.style.setProperty('--sequence-font-family', fontStack);
  }

  /**
   * Apply compact mode
   */
  applyCompactMode(enabled) {
    const body = document.body;
    if (enabled) {
      body.classList.add('compact-mode');
    } else {
      body.classList.remove('compact-mode');
    }
  }

  /**
   * Apply minimum line spacing setting
   */
  applyMinLineSpacing(minSpacing) {
    // Apply minimum line spacing to SequenceUtils if available
    if (window.genomeBrowser && window.genomeBrowser.sequenceUtils) {
      const sequenceUtils = window.genomeBrowser.sequenceUtils;
      if (sequenceUtils.setMinimumLineSpacing) {
        sequenceUtils.setMinimumLineSpacing(minSpacing);
        console.log(`🔧 [GeneralSettings] Applied minimum line spacing: ${minSpacing}px`);
      }
    }

    // Also set CSS custom property for immediate effect
    document.documentElement.style.setProperty('--min-sequence-line-spacing', `${minSpacing}px`);

    // Update all existing sequence lines
    const sequenceLines = document.querySelectorAll('.sequence-line');
    sequenceLines.forEach(line => {
      const currentMargin = getComputedStyle(line).marginBottom;
      const currentValue = parseInt(currentMargin);
      if (currentValue < minSpacing) {
        line.style.marginBottom = `${minSpacing}px`;
      }
    });
  }

  /**
   * Apply track height setting
   */
  applyTrackHeight(height) {
    let heightValue;
    switch (height) {
      case 'compact':
        heightValue = '60px';
        break;
      case 'expanded':
        heightValue = '120px';
        break;
      default:
        heightValue = '80px';
    }
    document.documentElement.style.setProperty('--default-track-height', heightValue);
  }

  setGenomeToolbarIconsOnly(iconsOnly) {
    this.updateSetting('genomeToolbarIconsOnly', iconsOnly);
    this.applyGenomeToolbarIconsOnly(iconsOnly);
  }

  applyGenomeToolbarIconsOnly(iconsOnly) {
    const enabled = iconsOnly === true;
    document.body.classList.toggle('genome-toolbar-icons-only', enabled);

    const checkbox = document.getElementById('genomeToolbarIconsOnly');
    if (checkbox) checkbox.checked = enabled;

    const toggle = document.getElementById('toggleGenomeToolbarDisplay');
    if (toggle) {
      toggle.setAttribute('aria-pressed', String(enabled));
    }
    this.updateGenomeToolbarLanguage();
    window.genomeBrowser?.uiManager?.updateSequenceToolbarDisplay?.();
  }

  updateGenomeToolbarLanguage() {
    const toggle = document.getElementById('toggleGenomeToolbarDisplay');
    if (!toggle) return;
    const iconsOnly = toggle.getAttribute('aria-pressed') === 'true';
    const key = iconsOnly ? 'workspace.toolbarLabels' : 'workspace.toolbarIcons';
    const defaultValue = iconsOnly ? 'Show toolbar icons and labels' : 'Show only toolbar icons';
    const label = window.i18nManager?.t(key, { defaultValue }) || defaultValue;
    toggle.dataset.tooltip = label;
    toggle.setAttribute('aria-label', label);
  }

  /**
   * Apply animations setting
   */
  applyAnimations(enabled) {
    // base.css turns transitions and animations off under this class
    document.body.classList.toggle('no-animations', enabled === false);
  }

  /**
   * "Move All Tracks Together" only applies to the transform-only drag. A live
   * drag always moves every track, so grey the control out and say why rather
   * than leave a checkbox that silently does nothing.
   */
  syncDragSettingControls(liveRender) {
    const checkbox = document.getElementById('enableGlobalDragging');
    if (checkbox) checkbox.disabled = liveRender;
    document.getElementById('enableGlobalDraggingGroup')?.classList.toggle('setting-overridden', liveRender);
    const note = document.getElementById('enableGlobalDraggingOverride');
    if (note) note.hidden = !liveRender;
  }

  /**
   * Apply feature setting
   */
  applyFeatureSetting(feature, enabled) {
    // Handle specific feature settings
    switch (feature) {
      case 'enableAnimations':
        this.applyAnimations(enabled);
        break;
      case 'enableGlobalDragging':
        // Move every track (on) or only the grabbed one (off) during a drag
        if (window.genomeBrowser?.setGlobalDragging) {
          window.genomeBrowser.setGlobalDragging(enabled);
        }
        break;
      case 'dragUpdateGeneFeatures':
        // Live-render the newly exposed region during drag
        if (window.genomeBrowser?.navigationManager?.setDragUpdateGeneFeatures) {
          window.genomeBrowser.navigationManager.setDragUpdateGeneFeatures(enabled);
        }
        this.syncDragSettingControls(enabled === true);
        break;
      case 'dragRealtimeSequenceUpdate':
        // Real-time vs unified bottom-sequence update during drag
        if (window.genomeBrowser?.navigationManager?.setDragRealtimeSequenceUpdate) {
          window.genomeBrowser.navigationManager.setDragRealtimeSequenceUpdate(enabled);
        }
        break;
      case 'enableWheelZoom':
      case 'wheelZoomToCursor':
      case 'wheelZoomSensitivity':
      case 'wheelZoomMinRange':
      case 'wheelZoomMaxRange':
      case 'invertWheelZoom':
      case 'wheelZoomModifier':
      case 'wheelZoomFeedback':
        this.syncWheelZoom();
        break;
      case 'enableFileCache':
      case 'cacheSize':
        this.configureFileCache();
        break;
      case 'enableContextualSuggestions':
        this.syncInterface();
        break;
      case 'enableGCContent':
      case 'enableProteinTranslation':
      case 'enableOperonPrediction':
      case 'maxGenesDisplay':
        this.refreshGenome();
        break;
    }

    // Emit event for other components to listen to
    window.dispatchEvent(
      new CustomEvent('settingChanged', {
        detail: { feature, enabled },
      })
    );
  }

  /**
   * Apply security settings to runtime services that support live updates.
   */
  applySecuritySettings() {
    const securitySettings = {
      securityProfile: this.settings.securityProfile || 'balanced',
      disableAiSecurityRestrictions: this.settings.disableAiSecurityRestrictions === true,
      warnBeforeAiFileWrites: this.settings.warnBeforeAiFileWrites === true,
      warnBeforeInternetDownloads: this.settings.warnBeforeInternetDownloads === true,
      showSecurityNotifications: this.settings.showSecurityNotifications === true,
      enablePluginSecurityValidation: this.settings.enablePluginSecurityValidation === true,
      enablePluginSandboxMode: this.settings.enablePluginSandboxMode !== false,
      blockUntrustedPluginSources: this.settings.blockUntrustedPluginSources !== false,
    };

    if (typeof document !== 'undefined' && document.body) {
      document.body.dataset.securityProfile = securitySettings.securityProfile;
      document.body.dataset.aiSecurityRestrictionsDisabled = String(securitySettings.disableAiSecurityRestrictions);
    }

    if (typeof window !== 'undefined') {
      if (window.pluginManagerV2?.options) {
        window.pluginManagerV2.options.enableSecurityValidation = securitySettings.enablePluginSecurityValidation;
      }

      if (window.pluginManagerV2?.marketplace?.options) {
        window.pluginManagerV2.marketplace.options.enableSecurityValidation =
          securitySettings.enablePluginSecurityValidation;
      }

      if (window.pluginMarketplace?.options) {
        window.pluginMarketplace.options.enableSecurityValidation = securitySettings.enablePluginSecurityValidation;
      }

      if (window.pluginManagementUI?.settings) {
        window.pluginManagementUI.settings.enablePluginSandbox = securitySettings.enablePluginSandboxMode;
        if (window.pluginManagementUI.settings.securitySettings) {
          window.pluginManagementUI.settings.securitySettings.enableSandboxMode =
            securitySettings.enablePluginSandboxMode;
          window.pluginManagementUI.settings.securitySettings.requireSecureContext =
            securitySettings.blockUntrustedPluginSources;
        }
        if (typeof window.pluginManagementUI.saveSettings === 'function') {
          window.pluginManagementUI.saveSettings();
        }
      }
    }

    if (this.configManager) {
      Promise.resolve(this.configManager.set('enablePluginSandbox', securitySettings.enablePluginSandboxMode)).catch(
        error => {
          console.warn('[GeneralSettings] Failed to persist plugin sandbox setting:', error);
        }
      );
      Promise.resolve(
        this.configManager.set(
          'marketplace.settings.enableSecurityValidation',
          securitySettings.enablePluginSecurityValidation
        )
      ).catch(error => {
        console.warn('[GeneralSettings] Failed to persist plugin security validation setting:', error);
      });
    }

    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(
        new CustomEvent('securitySettingsChanged', {
          detail: securitySettings,
        })
      );
    }
  }

  /**
   * Clear application cache
   */
  async clearCache() {
    try {
      await this.configureFileCache(true);
      window.genomeBrowser?.sequenceUtils?.clearRenderCache?.();
      // Remove cached data from localStorage, but never the keys that hold
      // settings or user data: those live here too (style hints, saved
      // endpoint configurations, BLAST+ setup, chat history, ...).
      const isProtected = key =>
        GeneralSettingsManager.PROTECTED_STORAGE_KEYS.includes(key) ||
        GeneralSettingsManager.PROTECTED_STORAGE_PREFIXES.some(prefix => key.startsWith(prefix));
      Object.keys(localStorage)
        .filter(key => /cache/i.test(key) && !isProtected(key))
        .forEach(key => localStorage.removeItem(key));

      // Clear any cached data in ConfigManager
      if (this.configManager && typeof this.configManager.clearCache === 'function') {
        await this.configManager.clearCache();
      }

      this.showNotification('Cache cleared successfully', 'success');
    } catch (error) {
      console.error('Failed to clear cache:', error);
      this.showNotification('Failed to clear cache', 'error');
    }
  }

  /**
   * Export every preference to a JSON file. Credentials (API keys, tokens,
   * Authorization headers) are left out; see ConfigManager.buildSettingsExport().
   */
  async exportSettings() {
    try {
      if (!this.configManager?.buildSettingsExport) {
        throw new Error('Configuration manager is unavailable');
      }

      // Write the panel's current values first so the file matches the screen
      await this.configManager.set('generalSettings', this.getSettings());
      const settingsData = this.configManager.buildSettingsExport();

      const blob = new Blob([JSON.stringify(settingsData, null, 2)], {
        type: 'application/json',
      });

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `codexomics-settings-${new Date().toISOString().split('T')[0]}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      this.showNotification('Settings exported (API keys and tokens are not included)', 'success');
    } catch (error) {
      console.error('Failed to export settings:', error);
      this.showNotification('Failed to export settings', 'error');
    }
  }

  /**
   * Import settings from a file written by exportSettings(). Older exports
   * that only held General Settings are accepted too. Credentials already on
   * this computer are kept when the file has none.
   */
  async importSettings() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';

    input.onchange = async e => {
      const file = e.target.files[0];
      if (!file) return;

      try {
        await this.importSettingsFromText(await file.text());
        this.showNotification('Settings imported. Some changes take effect after a restart.', 'success');
      } catch (error) {
        console.error('Failed to import settings:', error);
        this.showNotification('Failed to import settings: ' + error.message, 'error');
      }
    };

    input.click();
  }

  /**
   * Apply an exported settings file and refresh the panels that cache values.
   * @param {string} text - File contents
   * @returns {Promise<string[]>} The sections that were imported
   */
  async importSettingsFromText(text) {
    if (!this.configManager?.importSettingsExport) {
      throw new Error('Configuration manager is unavailable');
    }

    const data = JSON.parse(text);
    // Old General-only exports: validate against this panel's schema
    if (data && data.settings && !data.sections && !data.config) {
      data.settings = this.validateSettings(data.settings);
    }

    const imported = await this.configManager.importSettingsExport(data);

    if (imported.includes('generalSettings')) {
      await this.loadSettings();
      await window.themeManager?.setAppearance(this.settings);
      this.applySettings();
    }
    if (imported.includes('generalSettings') || imported.includes('externalTools')) {
      const manager = window.genomeBrowser?.externalToolsManager;
      if (manager) {
        await manager.loadSettings();
        manager.updateMainMenu();
        if (!window.settingsCenter?.dirtyHosts?.has('external')) {
          manager.populateModal();
          if (window.settingsCenter?.visitedHosts?.has('external')) window.settingsCenter.markHostClean('external');
        }
      }
    }
    window.chatBoxSettingsManager?.loadSettings?.();
    window.literatureSettings?.loadSettings?.();
    if (imported.includes('mcpServers')) {
      window.genomeBrowser?.mcpServerManager?.loadServerConfigurations?.();
    }
    if (imported.includes('blastTools')) {
      this.configManager.restoreBlastToolsToStorage?.();
    }
    return imported;
  }

  /**
   * Reset General Settings (Appearance through Security) to their defaults.
   * Model providers, ChatBox, agents, MCP servers and tools keep their own
   * configuration; each of their panels has its own reset.
   */
  async resetAllSettings() {
    if (
      !confirm(
        'Reset Appearance, Visualization, Navigation, Features, Caching and Security to their defaults? This cannot be undone.'
      )
    ) {
      return;
    }
    await this.restoreDefaultSettings();
  }

  /**
   * Restore the default General Settings without asking.
   */
  async restoreDefaultSettings() {
    try {
      if (window.i18nManager && window.i18nManager.getCurrentLanguage() !== 'en') {
        await window.i18nManager.changeLanguage('en');
      }
      this.settings = { ...this.defaultSettings, ...this.getExternalUrlSettings() };
      await window.themeManager?.setAppearance(this.settings);

      if (this.configManager) {
        await this.configManager.set('generalSettings', this.getSettings());
        await this.persistSettings();
      }

      this.updateUIFromSettings();
      this.applySettings();

      this.showNotification('General settings reset to defaults', 'success');
    } catch (error) {
      console.error('Failed to reset settings:', error);
      this.showNotification('Failed to reset settings', 'error');
    }
  }

  /**
   * Validate imported settings
   */
  validateSettings(settings) {
    const validated = {};
    const externalUrls = this.getExternalUrlSettings();

    for (const [key, defaultValue] of Object.entries(this.defaultSettings)) {
      if (key in settings) {
        const value = settings[key];
        const valid =
          key === 'accentColor'
            ? value === null || (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value))
            : key === 'dataCanvas'
              ? ['auto', 'light', 'dark'].includes(value)
              : typeof value === typeof defaultValue;

        if (valid) {
          validated[key] = value;
        } else {
          console.warn(`Invalid type for setting ${key}, using default`);
          validated[key] = defaultValue;
        }
      } else {
        validated[key] = Object.hasOwn(externalUrls, key) ? externalUrls[key] : defaultValue;
      }
    }

    return validated;
  }

  /** Populate About with the running application's version and runtime information. */
  async updateSystemInfo() {
    const about = document.getElementById('about-tab');
    if (!about) return;
    const setText = (id, text) => {
      const el = about.querySelector(`#${id}`);
      if (el) el.textContent = text;
    };

    const appVersion = window.VERSION_INFO?.fullVersion;
    const platform = window.nodeAPI?.platform;
    const platformName = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' }[platform];
    const architecture = window.os?.arch?.();
    const platformDetails = [platformName || platform || navigator.platform, architecture].filter(Boolean);
    const electron = navigator.userAgent.match(/\bElectron\/([\w.-]+)/)?.[1];
    const chromium = navigator.userAgent.match(/\bChrome\/([\w.-]+)/)?.[1];
    const node = window.nodeAPI?.version;
    const runtime = [electron && `Electron ${electron}`, chromium && `Chromium ${chromium}`, node && `Node.js ${node}`]
      .filter(Boolean)
      .join(' · ');
    const i18n = window.i18nManager;
    const unavailable = i18n?.t('settings:about.unavailable', { defaultValue: 'Unavailable' }) || 'Unavailable';
    const heap = performance.memory;
    const memory = heap
      ? `${Math.round(heap.usedJSHeapSize / 1048576)} MiB used / ${Math.round(heap.jsHeapSizeLimit / 1048576)} MiB limit`
      : unavailable;
    const version = appVersion
      ? i18n?.t('app.version', { version: appVersion, defaultValue: 'Version {{version}}' }) || `Version ${appVersion}`
      : i18n?.t('settings:about.versionUnavailable', { defaultValue: 'Version unavailable' }) || 'Version unavailable';
    setText('about-version', version);
    setText('platformInfo', platformDetails.join(' · ') || unavailable);
    setText('runtimeInfo', runtime || unavailable);
    setText('memoryInfo', memory);

    try {
      const language =
        window.i18nManager?.getCurrentLanguage?.() ||
        (await window.electronAPI?.getCurrentLanguage?.()) ||
        document.documentElement.lang;
      setText('languageInfo', language || unavailable);
    } catch (error) {
      console.warn('Could not read the application language:', error);
      setText('languageInfo', unavailable);
    }
  }

  /**
   * Show notification
   */
  showNotification(message, type = 'info') {
    const target =
      typeof this.genomeBrowser?.showNotification === 'function'
        ? this.genomeBrowser
        : typeof window !== 'undefined' && typeof window.genomeBrowser?.showNotification === 'function'
          ? window.genomeBrowser
          : null;
    if (target) {
      target.showNotification(message, type);
      return;
    }

    // Fallback when rendered outside the main genome browser
    const notification = document.createElement('div');
    notification.className = `notification notification-${type} show`;
    notification.setAttribute('role', type === 'error' ? 'alert' : 'status');
    notification.textContent = message;

    Object.assign(notification.style, {
      position: 'fixed',
      top: '20px',
      right: '20px',
      padding: '12px 20px',
      backgroundColor: type === 'success' ? '#d4edda' : type === 'error' ? '#f8d7da' : '#d1ecf1',
      color: type === 'success' ? '#155724' : type === 'error' ? '#721c24' : '#0c5460',
      border: `1px solid ${type === 'success' ? '#c3e6cb' : type === 'error' ? '#f5c6cb' : '#bee5eb'}`,
      borderRadius: '4px',
      zIndex: '9999',
      maxWidth: '300px',
      wordWrap: 'break-word',
      boxShadow: '0 2px 8px rgba(0,0,0,0.1)',
    });

    document.body.appendChild(notification);

    setTimeout(() => {
      if (notification.parentNode) {
        notification.parentNode.removeChild(notification);
      }
    }, 3000);
  }

  /**
   * Get current settings
   */
  getExternalUrlSettings() {
    const stored = this.configManager?.get?.('generalSettings', {}) || {};
    return Object.fromEntries(
      ['deepGeneResearchUrl', 'chopchopUrl', 'progenFixerUrl'].map(key => [
        key,
        stored[key] ?? this.settings?.[key] ?? this.defaultSettings?.[key],
      ])
    );
  }

  getSettings() {
    return { ...(this.settings || this.defaultSettings), ...this.getExternalUrlSettings() };
  }

  /**
   * Get a specific setting
   */
  getSetting(key, defaultValue = null) {
    const settings = this.getSettings();
    return settings[key] !== undefined ? settings[key] : defaultValue;
  }

  /**
   * Debug method to test tab switching manually
   */
  testTabSwitching() {
    console.log('🧪 [GeneralSettings] Testing tab switching...');

    const tabs = [...document.querySelectorAll('#generalSettingsModal .llm-provider-tabs .tab-button')].map(
      btn => btn.dataset.tab
    );
    let currentIndex = 0;

    const testNext = () => {
      if (currentIndex < tabs.length) {
        const tabName = tabs[currentIndex];
        console.log(`🧪 [GeneralSettings] Testing tab: ${tabName}`);
        this.switchTab(tabName);
        currentIndex++;
        setTimeout(testNext, 1000);
      } else {
        console.log('🧪 [GeneralSettings] Tab switching test completed');
      }
    };

    testNext();
  }

  /** Reset General Settings to their defaults. */
  resetToDefaults() {
    return this.resetAllSettings();
  }
}

// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
  module.exports = GeneralSettingsManager;
}

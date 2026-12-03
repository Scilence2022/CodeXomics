// @ts-check
/**
 * Benchmark UI - User interface for LLM benchmark system
 */
class BenchmarkUI {
  static SUITE_NAMES = {
    automatic_simple: 'Automatic Simple Tests',
    automatic_complex: 'Automatic Complex Tests',
    manual_suite: 'Manual Tests',
    manual_complex: 'Manual Complex Tests',
  };

  constructor(benchmarkFramework) {
    this.framework = benchmarkFramework;
    this.currentResults = null;
    this.isRunning = false;
    this.window = null;
    this.manualTestLock = false; // Prevent concurrent manual tests
    this.activeManualTestId = null;
    this.manualTestResults = {};
    this._dragMouseMoveHandler = null;
    this._dragMouseUpHandler = null;
    this._benchmarkStateChangedHandler = null;
    // Digest of the current run, rendered into the header when the interface is
    // collapsed. Kept separate from the progress panel's DOM counters so the
    // header reads correctly on a second run without depending on them.
    this.runStats = this.createEmptyRunStats();
    window.benchmarkUI = this;
    this.setupEventHandlers();
    this._registerGlobalHandlers();
  }

  /**
   * Register global event handlers for on-demand disk data loading.
   * The "Load Full Details from Disk" button calls window.__benchmarkLoadDiskData,
   * which reads the persisted JSON file and replaces the summary panel with the
   * full interaction display.
   */
  _registerGlobalHandlers() {
    window.__benchmarkLoadDiskData = async (diskPath, elementId) => {
      const container = document.getElementById(elementId);
      if (!container) return;
      try {
        container.innerHTML =
          '<div style="padding: 15px; text-align: center; color: var(--text-secondary, #7f8c8d);">⏳ Loading from disk...</div>';
        const framework = window.benchmarkFramework || this.framework;
        if (!framework || typeof framework.loadInteractionDataFromDisk !== 'function') {
          container.innerHTML =
            '<div style="padding: 15px; color: #e74c3c;">❌ Framework not available for disk loading</div>';
          return;
        }
        const data = await framework.loadInteractionDataFromDisk(diskPath);
        if (!data) {
          container.innerHTML =
            '<div style="padding: 15px; color: #e74c3c;">❌ Failed to load data — file may have been cleaned up</div>';
          return;
        }
        container.outerHTML = this._renderFullInteractionDisplay(data);
      } catch (err) {
        container.innerHTML = `<div style="padding: 15px; color: #e74c3c;">❌ Error loading from disk: ${this.escapeHtml(err.message)}</div>`;
      }
    };
    window.__benchmarkLoadDiskDataFromButton = btn => {
      if (!btn) return;
      const diskPath = btn.getAttribute('data-disk-path');
      const elementId = btn.getAttribute('data-element-id');
      if (diskPath && elementId) {
        window.__benchmarkLoadDiskData(diskPath, elementId);
      }
    };
  }

  /**
   * Show benchmark runner - Open in separate window
   */
  async showBenchmarkRunner() {
    console.log('🧪 Opening benchmark runner window...');

    try {
      // Directly open benchmark runner window
      this.showBenchmarkRunnerWindow();
      console.log('✅ Benchmark runner window opened');
    } catch (error) {
      console.error('❌ Failed to open benchmark runner:', error);
    }
  }

  /**
   * Show benchmark interface in main window
   */
  showBenchmarkInterface() {
    try {
      console.log('🎯 Starting benchmark interface display...');

      // CRITICAL FIX: Check if interface already exists
      const existingInterface = document.getElementById('benchmarkInterface');
      if (existingInterface) {
        console.log('⚠️ Benchmark interface already exists, focusing existing one');
        // Focus existing interface and ensure it's visible
        existingInterface.style.display = 'block';
        existingInterface.style.visibility = 'visible';
        existingInterface.style.opacity = '1';

        // If collapsed, expand it
        if (existingInterface.classList.contains('collapsed')) {
          this.toggleBenchmarkInterface();
        }

        return; // Exit early - do not create duplicate
      }

      // Create benchmark interface only if none exists
      const benchmarkInterface = this.createBenchmarkInterface();
      console.log('🔧 Benchmark interface created:', benchmarkInterface);

      // Add benchmark interface to body as an overlay
      document.body.appendChild(benchmarkInterface);
      window.i18nManager?.observeDOM(benchmarkInterface);
      console.log('✅ Benchmark interface added to body');

      // Ensure interface is visible with overlay positioning
      benchmarkInterface.style.display = 'block';
      benchmarkInterface.style.visibility = 'visible';
      benchmarkInterface.style.opacity = '1';
      benchmarkInterface.style.position = 'fixed';
      benchmarkInterface.style.top = '0';
      benchmarkInterface.style.left = '0';
      benchmarkInterface.style.width = '100vw';
      benchmarkInterface.style.height = '100vh';
      benchmarkInterface.style.zIndex = '9999999'; // Maximum z-index

      // Force immediate rendering
      benchmarkInterface.offsetHeight;
      benchmarkInterface.offsetWidth;

      // Setup interface event handlers
      this.setupBenchmarkInterfaceHandlers();
      console.log('🎮 Event handlers setup complete');

      // Make benchmark interface resizable
      if (window.resizableModalManager) {
        window.resizableModalManager.makeResizable('#benchmarkInterface');
        console.log('📐 Benchmark interface registered with ResizableModalManager');
      }

      // Dynamically update suite test counts from framework
      // Retry multiple times to ensure suites are loaded
      this.updateDynamicSuiteCounts(document);
      setTimeout(() => this.updateDynamicSuiteCounts(document), 1000);
      setTimeout(() => this.updateDynamicSuiteCounts(document), 2000);

      // Seed the collapsed-header digest — reopening mid-run has to show the
      // run in flight, not a blank line.
      this.updateHeaderStatus();
      // The suite counts arrive asynchronously; repaint once they land so an
      // idle header can name how many tests a run would cover.
      setTimeout(() => this.updateHeaderStatus(), 2100);

      // Restore previous results if available
      if (this.currentResults) {
        console.log('📊 Restoring previous benchmark results');
        this.displayMainWindowResults(this.currentResults);
      }
      this.syncResultActionButtons();
      this.syncRunControlButtons();

      // Verify interface is actually visible
      const isVisible =
        benchmarkInterface.offsetHeight > 0 &&
        benchmarkInterface.offsetWidth > 0 &&
        window.getComputedStyle(benchmarkInterface).display !== 'none';

      if (!isVisible) {
        console.warn('⚠️ Interface may not be visible, forcing display');
        benchmarkInterface.style.cssText = `
                    display: block !important;
                    visibility: visible !important;
                    opacity: 1 !important;
                    position: fixed !important;
                    top: 0 !important;
                    left: 0 !important;
                    width: 100vw !important;
                    height: 100vh !important;
                    z-index: 999999 !important;
                    background: linear-gradient(135deg, #f5f7fa 0%, #c3cfe2 100%) !important;
                `;
      }

      console.log('✅ Benchmark interface display complete');
    } catch (error) {
      console.error('❌ Failed to show benchmark interface:', error);

      // Emergency fallback: show alert with instructions
      alert(this.message('Failed to display benchmark interface. Please try restarting the application.'));

      throw error;
    }
  }

  message(source, values = {}) {
    return (
      window.i18nManager?.copy(source, values) ??
      source.replace(/\{\{(\w+)\}\}/g, (match, name) => String(values[name] ?? match))
    );
  }

  setMessage(element, source, values = {}, attribute = null) {
    if (!element) return;
    if (window.i18nManager) {
      window.i18nManager.bindMessage(element, source, values, attribute);
      return;
    }
    const text = this.message(source, values);
    if (attribute) element.setAttribute(attribute, text);
    else element.textContent = text;
  }

  /**
   * Fallback: Show benchmark runner in separate window
   */
  showBenchmarkRunnerWindow() {
    if (this.window && !this.window.closed) {
      this.window.focus();
      return;
    }

    const windowFeatures = 'width=1400,height=900,scrollbars=yes,resizable=yes,menubar=no,toolbar=no';
    this.window = window.open('', 'BenchmarkRunner', windowFeatures);

    // Generate and write HTML content directly
    this.window.document.write(this.generateBenchmarkHTML());
    this.window.document.close();

    // Setup window event handlers
    this.setupWindowEventHandlers();

    // Dynamically update suite test counts from framework
    // Retry multiple times to ensure suites are loaded
    this.updateDynamicSuiteCounts(this.window.document);
    setTimeout(() => this.updateDynamicSuiteCounts(this.window.document), 1000);
    setTimeout(() => this.updateDynamicSuiteCounts(this.window.document), 2000);

    console.log('🧪 Benchmark runner window opened (fallback mode)');
  }

  /**
   * Create benchmark interface for main window
   */
  createBenchmarkInterface() {
    const benchmarkInterface = document.createElement('div');
    benchmarkInterface.id = 'benchmarkInterface';
    benchmarkInterface.className = 'benchmark-interface';
    benchmarkInterface.innerHTML = `
            <style>
            @scope (#benchmarkInterface) {
                :scope {
                    position: fixed;
                    top: 0;
                    left: 0;
                    right: 0;
                    bottom: 0;
                    background: transparent;
                    z-index: 9999999 !important; /* MAXIMUM z-index to stay above all interface elements */
                    padding: 20px;
                    display: block !important;
                    visibility: visible !important;
                    pointer-events: none;
                }

                .benchmark-container {
                    position: relative; /* REQUIRED for absolute resize handles */
                    width: 90%;
                    max-width: 1400px;
                    margin: 0 auto;
                    background: rgba(255, 255, 255, 0.98);
                    border-radius: 15px;
                    padding: 30px;
                    box-shadow: 0 8px 30px rgba(0,0,0,0.25);
                    backdrop-filter: blur(10px);
                    border: 2px solid rgba(var(--primary-rgb), 0.3);
                    pointer-events: auto;
                    z-index: inherit; /* Inherit high z-index from parent */
                    max-height: calc(100vh - 40px);
                    display: flex;
                    flex-direction: column;
                }

                .benchmark-content {
                    flex: 1;
                    overflow-y: auto;
                    margin-top: 20px;
                }

                .benchmark-header {
                    text-align: center;
                    margin-bottom: 30px;
                    padding-bottom: 20px;
                    border-bottom: 3px solid var(--primary-color);
                    position: relative;
                    cursor: pointer;
                    transition: all 0.3s ease;
                }

                .benchmark-header:hover {
                    background: rgba(var(--primary-rgb), 0.05);
                }

                .header-content {
                    width: 100%;
                    padding: 0 60px;
                    box-sizing: border-box;
                }

                .header-controls {
                    position: absolute;
                    top: 50%;
                    right: 20px;
                    transform: translateY(-50%);
                    display: flex;
                    gap: 8px;
                    z-index: 10;
                }

                .minimize-benchmark-btn {
                    width: 40px;
                    height: 40px;
                    border: none;
                    background: var(--primary-color);
                    color: white;
                    border-radius: 50%;
                    cursor: pointer;
                    font-size: 18px;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    transition: all 0.3s ease;
                }

                .minimize-benchmark-btn:hover {
                    background: var(--primary-hover);
                    transform: scale(1.1);
                }

                .close-benchmark-btn {
                    width: 40px;
                    height: 40px;
                    border: none;
                    background: #e74c3c;
                    color: white;
                    border-radius: 50%;
                    cursor: pointer;
                    font-size: 18px;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    transition: all 0.3s ease;
                }

                .close-benchmark-btn:hover {
                    background: #c0392b;
                    transform: scale(1.1);
                }

               

                :scope.collapsed .benchmark-container {
                     /* Two lines now: the title and the run digest under it. */
                     height: 68px !important;
                     min-height: 68px !important;
                     max-width: 1400px !important;
                     padding: 8px 30px !important;
                     box-sizing: border-box !important;
                     
                     background: rgba(255, 255, 255, 0.98) !important; /* More opaque for visibility */
                     z-index: 9999999 !important; /* Maintain maximum z-index */
                     position: relative !important;
                     border: 3px solid rgba(var(--primary-rgb), 0.8) !important; /* Stronger border for visibility */
                     box-shadow: 0 20px 60px rgba(0,0,0,0.4) !important; /* Stronger shadow */
                     backdrop-filter: blur(15px) !important; /* Enhanced blur effect */
                     transform: translateZ(0) !important; /* Force hardware acceleration */
                     display: block !important;
                 }

                /* Hide content but keep header visible */
                :scope.collapsed .benchmark-content {
                    display: none !important;
                }

                :scope.collapsed .benchmark-header {
                    margin-bottom: 0;
                    padding-bottom: 0;
                    border-bottom: none;
                    display: block !important; /* Ensure header stays visible */
                }

                :scope.collapsed .benchmark-title {
                    font-size: 20px;
                    margin-bottom: 0;
                }

                /* Collapsed, the run digest is worth more than the tagline, so
                   it takes the subtitle's place on the one visible line. */
                :scope.collapsed .benchmark-subtitle {
                    display: none;
                }

                .benchmark-header-status {
                    display: none;
                }

                :scope.collapsed .benchmark-header-status {
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    flex-wrap: nowrap;
                    overflow: hidden;
                    gap: 6px;
                    margin-top: 2px;
                    font-size: 12px;
                    font-weight: 600;
                    color: var(--text-secondary);
                    white-space: nowrap;
                }

                .benchmark-header-status .status-sep {
                    opacity: 0.4;
                }

                .benchmark-header-status .status-chip {
                    display: inline-flex;
                    align-items: center;
                    gap: 5px;
                    padding: 2px 8px;
                    border-radius: 10px;
                    background: rgba(var(--primary-rgb), 0.12);
                    color: var(--primary-color);
                    text-transform: uppercase;
                    letter-spacing: 0.4px;
                    font-size: 11px;
                }

                .benchmark-header-status .status-chip.is-running {
                    background: rgba(52, 152, 219, 0.15);
                    color: #2980b9;
                }

                .benchmark-header-status .status-chip.is-completed {
                    background: rgba(39, 174, 96, 0.15);
                    color: #27ae60;
                }

                .benchmark-header-status .status-chip.is-stopped {
                    background: rgba(231, 76, 60, 0.15);
                    color: #c0392b;
                }

                .benchmark-header-status .status-chip.is-paused {
                    background: rgba(243, 156, 18, 0.18);
                    color: #d68910;
                }

                .benchmark-header-status .status-pass {
                    color: #27ae60;
                }

                .benchmark-header-status .status-fail {
                    color: #e74c3c;
                }

                /* The test id is the one unbounded field here — let it ellipsis
                   rather than push the tally and timer off the line. */
                .benchmark-header-status .status-current {
                    max-width: 260px;
                    overflow: hidden;
                    text-overflow: ellipsis;
                    font-weight: 500;
                    opacity: 0.85;
                }

                .expand-indicator {
                    display: none;
                    position: absolute;
                    bottom: 5px;
                    left: 50%;
                    transform: translateX(-50%);
                    background: rgba(var(--primary-rgb), 0.2);
                    color: var(--primary-color);
                    padding: 2px 8px;
                    border-radius: 10px;
                    font-size: 10px;
                    font-weight: 600;
                }

                :scope.collapsed .expand-indicator {
                    display: block;
                }

                .benchmark-title {
                    font-size: 30px;
                    font-weight: 800;
                    letter-spacing: 0.5px;
                    margin: 0 0 6px;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    gap: 12px;
                }

                .benchmark-title .title-icon {
                    font-size: 0.85em;
                    filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.15));
                }

                .benchmark-title .title-text {
                    background: linear-gradient(135deg, var(--primary-color) 0%, var(--primary-hover) 100%);
                    -webkit-background-clip: text;
                    background-clip: text;
                    -webkit-text-fill-color: transparent;
                    color: transparent;
                }

                .benchmark-subtitle {
                    font-size: 14px;
                    color: var(--text-secondary);
                    font-weight: 500;
                    letter-spacing: 0.3px;
                    text-transform: uppercase;
                }

                .benchmark-section {
                    background: var(--bg-primary, #ffffff);
                    border-radius: 12px;
                    padding: 25px;
                    margin-bottom: 25px;
                    box-shadow: 0 4px 20px rgba(0,0,0,0.08);
                    border: 1px solid rgba(var(--primary-rgb), 0.15);
                }

                .benchmark-section h2 {
                    color: var(--text-primary);
                    font-size: 20px;
                    margin-bottom: 20px;
                    display: flex;
                    align-items: center;
                    gap: 10px;
                }

                .config-grid {
                    display: grid;
                    grid-template-columns: 2fr 1fr 1fr;
                    gap: 30px;
                }

                .config-group h3 {
                    color: var(--text-secondary);
                    font-size: 16px;
                    font-weight: 600;
                    margin-bottom: 15px;
                    display: flex;
                    align-items: center;
                    gap: 8px;
                }

                .checkbox-grid {
                    display: grid;
                    grid-template-columns: 1fr 1fr;
                    gap: 10px;
                }

                .checkbox-item {
                    display: flex;
                    align-items: center;
                    gap: 10px;
                    cursor: pointer;
                    font-size: 14px;
                    color: var(--text-secondary);
                    padding: 8px;
                    border-radius: 6px;
                    transition: background 0.2s ease;
                }

                .checkbox-item:hover {
                    background: var(--bg-secondary);
                }

                .checkbox-item input[type="checkbox"] {
                    width: 18px;
                    height: 18px;
                    accent-color: var(--primary-color);
                }

                .form-group {
                    display: flex;
                    flex-direction: column;
                    gap: 12px;
                }

                .form-item {
                    display: flex;
                    align-items: center;
                    gap: 10px;
                    font-size: 14px;
                }

                select {
                    padding: 10px 12px;
                    border: 2px solid var(--border-color);
                    border-radius: 6px;
                    font-size: 14px;
                    background: var(--bg-primary);
                    color: var(--text-primary);
                    width: 100%;
                }

                .btn-group {
                    display: flex;
                    flex-wrap: wrap;
                    justify-content: center;
                    gap: 12px;
                    margin-top: 25px;
                }

                .btn-warning {
                    background: linear-gradient(135deg, #f39c12 0%, #d68910 100%);
                    color: white;
                }

                .form-item.is-disabled {
                    opacity: 0.55;
                    cursor: not-allowed;
                }

                .results-filter-btn {
                    padding: 6px 12px;
                    border: 1px solid var(--border-color, #d1d5db);
                    border-radius: 4px;
                    background: var(--bg-primary, #ffffff);
                    color: var(--text-primary, #1f2937);
                    cursor: pointer;
                    font-size: 13px;
                    font-weight: 500;
                    transition: all 0.2s ease;
                }

                .results-filter-btn.active {
                    background: var(--primary-color, #3498db);
                    color: #ffffff;
                    border-color: var(--primary-color, #3498db);
                }

                .result-test-card {
                    padding: 12px;
                    margin: 8px 0;
                    border-radius: 6px;
                    color: var(--text-primary, #1f2937);
                }

                .result-test-card.is-passed {
                    background: rgba(39, 174, 96, 0.12);
                    border-left: 4px solid #28a745;
                }

                .result-test-card.is-failed {
                    background: rgba(231, 76, 60, 0.12);
                    border-left: 4px solid #dc3545;
                }

                .result-test-card.is-skipped {
                    background: rgba(243, 156, 18, 0.12);
                    border-left: 4px solid #f39c12;
                }

                .btn {
                    padding: 12px 24px;
                    border: none;
                    border-radius: 8px;
                    font-size: 14px;
                    font-weight: 600;
                    cursor: pointer;
                    transition: all 0.3s ease;
                    display: flex;
                    align-items: center;
                    gap: 8px;
                }

                .btn:hover {
                    transform: translateY(-2px);
                    box-shadow: 0 6px 20px rgba(0,0,0,0.2);
                }

                .btn:disabled {
                    opacity: 0.5;
                    cursor: not-allowed;
                    transform: none;
                    box-shadow: none;
                }

                .btn-primary {
                    background: linear-gradient(135deg, var(--primary-color) 0%, var(--primary-hover) 100%);
                    color: white;
                }

                .btn-danger {
                    background: linear-gradient(135deg, #e74c3c 0%, #c0392b 100%);
                    color: white;
                }

                .btn-success {
                    background: linear-gradient(135deg, #27ae60 0%, #229954 100%);
                    color: white;
                }

                .progress-container {
                    margin-bottom: 20px;
                }

                .progress-bar {
                    width: 100%;
                    height: 12px;
                    background: var(--bg-tertiary);
                    border-radius: 6px;
                    overflow: hidden;
                    margin-bottom: 15px;
                }

                .progress-fill {
                    height: 100%;
                    background: linear-gradient(90deg, var(--primary-color) 0%, #27ae60 100%);
                    width: 0%;
                    transition: width 0.3s ease;
                }

                .progress-info {
                    display: grid;
                    grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
                    gap: 15px;
                }

                .progress-item {
                    display: flex;
                    justify-content: space-between;
                    align-items: center;
                    padding: 10px 15px;
                    background: var(--bg-secondary);
                    border-radius: 6px;
                    border-left: 4px solid var(--primary-color);
                }

                .progress-label {
                    color: var(--text-secondary);
                    font-weight: 500;
                    font-size: 13px;
                }

                .progress-value {
                    color: var(--text-primary);
                    font-weight: 700;
                    font-size: 14px;
                }

                .results-summary {
                    display: grid;
                    grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
                    gap: 20px;
                    margin-bottom: 25px;
                }

                .checkbox-item span small {
                    color: var(--text-secondary);
                    font-weight: 500;
                    font-size: 12px;
                    margin-left: 5px;
                    background: rgba(var(--primary-rgb), 0.1);
                    padding: 2px 6px;
                    border-radius: 10px;
                    border: 1px solid rgba(var(--primary-rgb), 0.2);
                }

                .summary-card {
                    background: var(--chat-user-bg);
                    color: white;
                    padding: 25px;
                    border-radius: 12px;
                    text-align: center;
                    box-shadow: 0 6px 25px rgba(var(--primary-rgb), 0.3);
                }

                .summary-card h3 {
                    font-size: 16px;
                    margin-bottom: 10px;
                    opacity: 0.9;
                }

                .summary-card .value {
                    font-size: 32px;
                    font-weight: bold;
                    margin-bottom: 5px;
                }

                .summary-card .unit {
                    font-size: 14px;
                    opacity: 0.8;
                }

                /* Dark mode support */
                @media (prefers-color-scheme: dark) {
                    .benchmark-container {
                        background: rgba(31, 41, 55, 0.98);
                        border-color: rgba(var(--primary-rgb), 0.4);
                    }
                    :scope.collapsed .benchmark-container {
                        background: rgba(31, 41, 55, 0.98) !important;
                    }
                    .benchmark-section {
                        background: var(--bg-primary);
                        border-color: var(--border-color);
                    }
                    select, input[type="text"] {
                        background: var(--bg-secondary);
                        color: var(--text-primary);
                        border-color: var(--border-color);
                    }
                }
            }
            </style>

            <div class="benchmark-container modal-content resizable">
                <div class="benchmark-header" id="benchmarkHeader">
                    <div class="header-content">
                        <h1 class="benchmark-title">
                            <span class="title-icon">🧪</span>
                            <span class="title-text" data-i18n-copy>CodeXomics Benchmark</span>
                            <span class="title-icon">🧪</span>
                        </h1>
                        <div class="benchmark-subtitle" data-i18n-copy>LLM Instruction Following Benchmark</div>
                        <!-- Collapsed-only digest of the run; see updateHeaderStatus() -->
                        <div class="benchmark-header-status" id="benchmarkHeaderStatus"></div>
                    </div>
                    <div class="header-controls">
                        <button class="minimize-benchmark-btn" onclick="event.stopPropagation(); window.benchmarkUI.toggleBenchmarkInterface()" data-i18n-copy-attrs="title" title="Minimize/Expand Interface">
                            <i class="fas fa-chevron-up" id="toggleIcon"></i>
                        </button>
                        <button class="close-benchmark-btn" onclick="event.stopPropagation(); window.benchmarkUI.closeBenchmarkInterface()" data-i18n-copy-attrs="title" title="Close Benchmark Interface">
                            <i class="fas fa-times"></i>
                        </button>
                    </div>
                </div>

                <div class="benchmark-content">
                    <!-- Configuration Section -->
                    <div class="benchmark-section" id="configSection">
                        <h2 data-i18n-copy>⚙️ Configuration</h2>
                        <div class="config-grid">
                            <div class="config-group">
                                <h3 data-i18n-copy>📋 Test Suites</h3>
                                <div class="checkbox-grid">
                                    <div style="display: flex; align-items: center; justify-content: space-between;">
                                        <label class="checkbox-item" style="flex: 1;">
                                            <input type="checkbox" id="suite-automatic_simple" checked>
                                            <span data-i18n-copy>Automatic Simple Tests <small id="count-automatic_simple" data-i18n-copy>(... tests)</small></span>
                                        </label>
                                        <button type="button" class="configure-tests-btn" data-suite="automatic_simple" style="background: none; border: none; cursor: pointer; padding: 5px; font-size: 16px; transition: transform 0.2s;" data-i18n-copy-attrs="title" title="Configure specific tests">⚙️</button>
                                    </div>
                                    <div style="display: flex; align-items: center; justify-content: space-between;">
                                        <label class="checkbox-item" style="flex: 1;">
                                            <input type="checkbox" id="suite-automatic_complex" checked>
                                            <span data-i18n-copy>Automatic Complex Tests <small id="count-automatic_complex" data-i18n-copy>(... tests)</small></span>
                                        </label>
                                        <button type="button" class="configure-tests-btn" data-suite="automatic_complex" style="background: none; border: none; cursor: pointer; padding: 5px; font-size: 16px; transition: transform 0.2s;" data-i18n-copy-attrs="title" title="Configure specific tests">⚙️</button>
                                    </div>
                                    <div style="display: flex; align-items: center; justify-content: space-between;">
                                        <label class="checkbox-item" style="flex: 1;">
                                            <input type="checkbox" id="suite-manual_suite">
                                            <span data-i18n-copy>👥 Manual Tests <small id="count-manual_suite" data-i18n-copy>(... tests)</small></span>
                                        </label>
                                        <button type="button" class="configure-tests-btn" data-suite="manual_suite" style="background: none; border: none; cursor: pointer; padding: 5px; font-size: 16px; transition: transform 0.2s;" data-i18n-copy-attrs="title" title="Configure specific tests">⚙️</button>
                                    </div>
                                    <div style="display: flex; align-items: center; justify-content: space-between;">
                                        <label class="checkbox-item" style="flex: 1;">
                                            <input type="checkbox" id="suite-manual_complex">
                                            <span data-i18n-copy>🧠 Manual Complex Tests <small id="count-manual_complex" data-i18n-copy>(... tests)</small></span>
                                        </label>
                                        <button type="button" class="configure-tests-btn" data-suite="manual_complex" style="background: none; border: none; cursor: pointer; padding: 5px; font-size: 16px; transition: transform 0.2s;" data-i18n-copy-attrs="title" title="Configure specific tests">⚙️</button>
                                    </div>
                                </div>
                            </div>
                            <div class="config-group">
                                <h3 data-i18n-copy>⚙️ Options</h3>
                                <div class="form-group">
                                    <label class="form-item">
                                        <input type="checkbox" id="generateReport" checked>
                                        <span data-i18n-copy>📊 Generate Report</span>
                                    </label>
                                    <label class="form-item">
                                        <input type="checkbox" id="includeCharts" checked>
                                        <span data-i18n-copy>📈 Include Charts</span>
                                    </label>
                                    <label class="form-item">
                                        <input type="checkbox" id="includeRawData">
                                        <span data-i18n-copy>📋 Include Raw Data</span>
                                    </label>
                                    <label class="form-item">
                                        <input type="checkbox" id="includeLLMInteractions" checked>
                                        <span data-i18n-copy>🤖 Include LLM Interaction Details</span>
                                    </label>
                                    <label class="form-item">
                                        <input type="checkbox" id="llmInteractionsFailedOnly">
                                        <span data-i18n-copy>❌ Only Failed LLM Interactions</span>
                                    </label>
                                    <label class="form-item">
                                        <input type="checkbox" id="stopOnError">
                                        <span data-i18n-copy>🛑 Stop on Error</span>
                                    </label>
                                    <label class="form-item">
                                        <input type="checkbox" id="verboseLogging">
                                        <span data-i18n-copy>📝 Verbose Logging</span>
                                    </label>
                                </div>
                            </div>
                            <div class="config-group">
                                <h3 data-i18n-copy>⏱️ Settings</h3>
                                <div class="form-group">
                                    <div>
                                        <label style="display: block; margin-bottom: 8px; color: var(--text-secondary); font-weight: 500;" data-i18n-copy>Test Timeout:</label>
                                        <select id="testTimeout">
                                            <option value="-1" data-i18n-copy>Use Individual Test Timeouts</option>
                                            <option value="15000" data-i18n-copy>15 seconds</option>
                                            <option value="30000" data-i18n-copy>30 seconds</option>
                                            <option value="60000" data-i18n-copy>60 seconds</option>
                                            <option value="120000" data-i18n-copy>2 minutes</option>
                                            <option value="180000" data-i18n-copy>3 minutes</option>
                                            <option value="240000" data-i18n-copy>4 minutes</option>
                                            <option value="300000" selected data-i18n-copy>5 minutes</option>
                                            <option value="600000" data-i18n-copy>10 minutes</option>
                                        </select>
                                        <small style="color: #6c757d; font-size: 12px; margin-top: 4px; display: block;" data-i18n-copy>
                                            ⏱️ Global timeout or use individual test settings
                                        </small>
                                    </div>
                                    <div>
                                        <label style="display: block; margin-bottom: 8px; color: var(--text-secondary); font-weight: 500;" data-i18n-copy>Harness Mode:</label>
                                        <select id="benchmarkHarnessMode">
                                            <option value="production-parity" selected data-i18n-copy>Production parity (same pipeline as ChatBox)</option>
                                            <option value="oracle-assisted" data-i18n-copy>Oracle-assisted (legacy controlled run)</option>
                                        </select>
                                        <small style="color: #6c757d; font-size: 12px; margin-top: 4px; display: block;" data-i18n-copy>
                                            Only production-parity results reflect what a ChatBox user gets. Never compare the two modes.
                                        </small>
                                    </div>
                                    <div>
                                        <label style="display: block; margin-bottom: 8px; color: var(--text-secondary); font-weight: 500;" data-i18n-copy>Batch Delay (Rate Limit):</label>
                                        <select id="testDelay">
                                            <option value="0" selected data-i18n-copy>No delay</option>
                                            <option value="60000" data-i18n-copy>1 minute</option>
                                            <option value="120000" data-i18n-copy>2 minutes</option>
                                            <option value="180000" data-i18n-copy>3 minutes</option>
                                            <option value="240000" data-i18n-copy>4 minutes</option>
                                            <option value="300000" data-i18n-copy>5 minutes</option>
                                        </select>
                                        <small style="color: var(--text-secondary, #6c757d); font-size: 12px; margin-top: 4px; display: block;" data-i18n-copy>
                                            ⏱️ Delay every 10 tests to avoid rate limits
                                        </small>
                                    </div>
                                    <div>
                                        <label style="display: block; margin-bottom: 8px; color: var(--text-secondary); font-weight: 500;" data-i18n-copy>Execution Mode:</label>
                                        <select id="concurrency" disabled data-i18n-copy-attrs="title" title="Tests share the active browser and ChatBox session and therefore run sequentially">
                                            <option value="1" selected data-i18n-copy>Sequential (1 test at a time)</option>
                                        </select>
                                        <small style="color: var(--text-secondary, #6c757d); font-size: 12px; margin-top: 4px; display: block;" data-i18n-copy>
                                            🔒 Sequential execution prevents cross-test state contamination
                                        </small>
                                    </div>
                                    <div>
                                        <label style="display: block; margin-bottom: 8px; color: var(--text-secondary); font-weight: 500;" data-i18n-copy>📁 Default File Directory:</label>
                                        <div style="display: flex; gap: 8px; align-items: center;">
                                            <input type="text" id="defaultFileDirectory"
                                                   value=""
                                                   style="flex: 1; padding: 8px 12px; border: 2px solid var(--border-color, #e1e8ed); border-radius: 6px; font-size: 14px; background: var(--bg-primary, white); color: var(--text-primary, #1f2937);"
                                                   data-i18n-copy-attrs="placeholder" placeholder="Leave empty to use current working directory...">
                                            <button type="button" id="browseDirectoryBtn"
                                                    style="padding: 8px 12px; border: 2px solid var(--primary-color, #3498db); background: var(--primary-color, #3498db); color: white; border-radius: 6px; cursor: pointer; font-size: 12px;"
                                                    data-i18n-copy-attrs="title" title="Browse for directory">
                                                📁
                                            </button>
                                        </div>
                                        <small style="color: var(--text-secondary, #6c757d); font-size: 12px; margin-top: 4px; display: block;" data-i18n-copy>
                                            💡 Working directory for benchmark file operations (optional)
                                        </small>
                                    </div>
                                </div>
                            </div>
                        </div>
                        
                        <div class="btn-group">
                            <button class="btn btn-primary" id="startBenchmark">
                                <span>▶️</span> <span data-i18n-copy>Start Benchmark</span>
                            </button>
                            <button class="btn btn-warning" id="pauseBenchmark" disabled title="Pause before the next test" data-i18n-copy-attrs="title">
                                <span class="pause-icon">⏸️</span> <span class="pause-label" data-i18n-copy>Pause</span>
                            </button>
                            <button class="btn btn-danger" id="stopBenchmark" disabled>
                                <span>⏹️</span> <span data-i18n-copy>Stop</span>
                            </button>
                            <button class="btn btn-success" id="exportResults" disabled data-i18n-copy-attrs="title" title="Export benchmark results as JSON">
                                <span>📊</span> <span data-i18n-copy>Export JSON</span>
                            </button>
                            <button class="btn" id="exportCSVReport" disabled style="background: #16a085; color: white;" data-i18n-copy-attrs="title" title="Export per-test benchmark table as CSV">
                                <span>📄</span> <span data-i18n-copy>Export CSV</span>
                            </button>
                            <button class="btn" id="exportHTMLReport" disabled style="background: #2980b9; color: white;" data-i18n-copy-attrs="title" title="Export standalone visual HTML report">
                                <span>🌐</span> <span data-i18n-copy>Export HTML Report</span>
                            </button>
                            <button class="btn" id="viewDynamicToolsStats" disabled style="background: #2c7be5; color: white;">
                                <span>🧰</span> <span data-i18n-copy>Dynamic Tools Stats</span>
                            </button>
                            <button class="btn" id="exportLLMInteractions" disabled style="background: #9b59b6; color: white;" data-i18n-copy-attrs="title" title="Export captured LLM interaction details">
                                <span>🤖</span> <span data-i18n-copy>Export LLM Interactions</span>
                            </button>
                            <button class="btn" id="testManualDialog" style="background: #f39c12; color: white;" data-i18n-copy-attrs="title" title="Test Manual Dialog System">
                                <span>🗪</span> <span data-i18n-copy>Test Manual Dialog</span>
                            </button>
                        </div>
                    </div>

                    <!-- Progress Section -->
                    <div class="benchmark-section" id="progressSection" style="display: none;">
                        <h2 data-i18n-copy>📊 Progress</h2>
                        <div class="progress-container">
                            <div class="progress-bar">
                                <div class="progress-fill" id="progressFill"></div>
                            </div>
                            <div class="progress-info">
                                <div class="progress-item">
                                    <span class="progress-label" data-i18n-copy>Progress:</span>
                                    <span class="progress-value" id="progressPercentage">0.0%</span>
                                </div>
                                <div class="progress-item">
                                    <span class="progress-label" data-i18n-copy>Current Suite:</span>
                                    <span class="progress-value" id="currentSuite">-</span>
                                </div>
                                <div class="progress-item">
                                    <span class="progress-label" data-i18n-copy>Current Test:</span>
                                    <span class="progress-value" id="currentTest">-</span>
                                </div>
                                <div class="progress-item">
                                    <span class="progress-label" data-i18n-copy>Completed:</span>
                                    <span class="progress-value" id="completedTests">0</span>
                                </div>
                                <div class="progress-item">
                                    <span class="progress-label" data-i18n-copy>Passed:</span>
                                    <span class="progress-value" id="passedTests">0</span>
                                </div>
                                <div class="progress-item">
                                    <span class="progress-label" data-i18n-copy>Failed:</span>
                                    <span class="progress-value" id="failedTests">0</span>
                                </div>
                                <div class="progress-item">
                                    <span class="progress-label" data-i18n-copy>Elapsed:</span>
                                    <span class="progress-value" id="elapsedTime">00:00</span>
                                </div>
                                <div class="progress-item">
                                    <span class="progress-label" data-i18n-copy>Provider:</span>
                                    <span class="progress-value" id="currentProvider">-</span>
                                </div>
                                <div class="progress-item">
                                    <span class="progress-label" data-i18n-copy>Model:</span>
                                    <span class="progress-value" id="currentModel">-</span>
                                </div>
                                <div class="progress-item">
                                    <span class="progress-label" data-i18n-copy>Multi-Agent:</span>
                                    <span class="progress-value" id="currentAgentMode">-</span>
                                </div>
                            </div>
                        </div>
                    </div>

                    <!-- Results Section -->
                    <div class="benchmark-section" id="resultsSection" style="display: none;">
                        <h2 data-i18n-copy>📈 Results</h2>
                        <div class="results-summary" id="resultsSummary"></div>
                        <div id="resultsContent"></div>
                    </div>
                </div>
                
                <!-- Resize handles -->
                <div class="resize-handle resize-handle-n"></div>
                <div class="resize-handle resize-handle-s"></div>
                <div class="resize-handle resize-handle-e"></div>
                <div class="resize-handle resize-handle-w"></div>
                <div class="resize-handle resize-handle-ne"></div>
                <div class="resize-handle resize-handle-nw"></div>
                <div class="resize-handle resize-handle-se"></div>
                <div class="resize-handle resize-handle-sw"></div>
            </div>

            <!-- Test Selection Modal -->
            <div id="testSelectionModal" style="display: none; position: fixed; top: 0; left: 0; width: 100vw; height: 100vh; background: rgba(0,0,0,0.5); z-index: 99999999; align-items: center; justify-content: center; pointer-events: auto;">
                <div class="modal-content resizable" style="background: var(--bg-primary, white); color: var(--text-primary, #1f2937); border-radius: 12px; width: 80%; max-width: 820px; max-height: 80vh; display: flex; flex-direction: column; box-shadow: 0 10px 40px rgba(0,0,0,0.3); pointer-events: auto; position: relative;">
                    <div class="modal-header" style="display: flex; align-items: center; justify-content: space-between; padding: 16px 20px; border-bottom: 1px solid var(--border-color, #eee);">
                        <h2 style="margin: 0; font-size: 20px; color: var(--text-primary, #333);" id="testSelectionTitle">
                            <span data-i18n-copy>Select Tests</span><span id="testSelectionSuite" hidden> - <span></span></span>
                        </h2>
                        <button id="closeTestSelectionBtn" type="button" style="background: none; border: none; font-size: 24px; cursor: pointer; color: var(--text-secondary, #666);">&times;</button>
                    </div>
                    <div style="padding: 10px 20px; border-bottom: 1px solid var(--border-color, #eee); display: flex; flex-wrap: wrap; gap: 10px; align-items: center; background: var(--bg-secondary, #f9f9f9);">
                        <input type="text" id="testSelectionSearch" data-i18n-copy-attrs="placeholder" placeholder="Filter tests by id, name, or description..." style="flex: 1; min-width: 200px; padding: 6px 10px; border: 1px solid var(--border-color, #d1d5db); border-radius: 6px; font-size: 13px; background: var(--bg-primary, white); color: var(--text-primary, #1f2937);">
                        <button id="selectAllTestsBtn" type="button" class="btn btn-primary" style="padding: 6px 12px; font-size: 13px; margin: 0;" data-i18n-copy>Select Visible</button>
                        <button id="deselectAllTestsBtn" type="button" class="btn btn-danger" style="padding: 6px 12px; font-size: 13px; margin: 0;" data-i18n-copy>Deselect Visible</button>
                        <span id="testSelectionCount" style="font-size: 13px; color: var(--text-secondary, #666); align-self: center;" data-i18n-copy>0 selected</span>
                    </div>
                    <div id="testSelectionList" style="padding: 20px; overflow-y: auto; flex: 1; display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 10px;">
                        <!-- Checkboxes injected here -->
                    </div>
                    <div style="padding: 16px 20px; border-top: 1px solid var(--border-color, #eee); text-align: right; background: var(--bg-secondary, #f9f9f9); border-radius: 0 0 12px 12px;">
                        <button id="saveTestSelectionBtn" type="button" class="btn btn-success" style="margin: 0; display: inline-flex;" data-i18n-copy>Save Selection</button>
                    </div>
                    
                    <!-- Resize handles -->
                    <div class="resize-handle resize-handle-n"></div>
                    <div class="resize-handle resize-handle-s"></div>
                    <div class="resize-handle resize-handle-e"></div>
                    <div class="resize-handle resize-handle-w"></div>
                    <div class="resize-handle resize-handle-ne"></div>
                    <div class="resize-handle resize-handle-nw"></div>
                    <div class="resize-handle resize-handle-se"></div>
                    <div class="resize-handle resize-handle-sw"></div>
                </div>
            </div>
        `;

    return benchmarkInterface;
  }

  /**
   * Toggle benchmark interface between collapsed and expanded states
   */
  toggleBenchmarkInterface() {
    const benchmarkInterface = document.getElementById('benchmarkInterface');
    const toggleIcon = document.getElementById('toggleIcon');

    if (!benchmarkInterface) return;

    const isCollapsed = benchmarkInterface.classList.contains('collapsed');

    if (isCollapsed) {
      // Expand
      benchmarkInterface.classList.remove('collapsed');
      if (toggleIcon) {
        toggleIcon.className = 'fas fa-chevron-up';
      }
      console.log('🔼 Benchmark interface expanded');
    } else {
      // Collapse
      benchmarkInterface.classList.add('collapsed');
      if (toggleIcon) {
        toggleIcon.className = 'fas fa-chevron-down';
      }
      // The header is the only thing left on screen — repaint the digest so it
      // is current the moment it becomes visible, not a tick later.
      this.updateHeaderStatus();
      console.log('🔽 Benchmark interface collapsed');
    }
  }

  /**
   * Close benchmark interface
   */
  closeBenchmarkInterface() {
    console.log('📜 Closing benchmark interface...');

    // Stop any running benchmark first while DOM/state is still intact
    if (this.isRunning) {
      this.stopMainWindowBenchmark();
    }

    // Remove global drag and manual test listeners to avoid leaks across re-opens
    this._cleanupInterfaceListeners();

    // Remove benchmark interface
    const benchmarkInterface = document.getElementById('benchmarkInterface');
    if (benchmarkInterface) {
      benchmarkInterface.remove();
    }

    // Clean up drag styles
    const dragStyles = document.getElementById('benchmark-drag-styles');
    if (dragStyles) {
      dragStyles.remove();
    }

    // Reset handlers flag to allow fresh setup next time
    this.handlersSetup = false;

    console.log('✅ Benchmark interface closed and cleaned up');
  }

  _cleanupInterfaceListeners() {
    if (this._dragMouseMoveHandler) {
      document.removeEventListener('mousemove', this._dragMouseMoveHandler);
      this._dragMouseMoveHandler = null;
    }
    if (this._dragMouseUpHandler) {
      document.removeEventListener('mouseup', this._dragMouseUpHandler);
      this._dragMouseUpHandler = null;
    }
    if (this.manualTestRequiredHandler) {
      document.removeEventListener('manualTestRequired', this.manualTestRequiredHandler);
      this.manualTestRequiredHandler = null;
    }
    if (this.manualTestCompletedHandler) {
      document.removeEventListener('manualTestCompleted', this.manualTestCompletedHandler);
      this.manualTestCompletedHandler = null;
    }
    if (this._testSelectionKeydownHandler) {
      document.removeEventListener('keydown', this._testSelectionKeydownHandler);
      this._testSelectionKeydownHandler = null;
    }
  }

  /**
   * Setup benchmark interface event handlers
   */
  setupBenchmarkInterfaceHandlers() {
    // CRITICAL FIX: Prevent duplicate handler setup
    if (this.handlersSetup) {
      console.log('⚠️ Event handlers already setup, skipping duplicate setup');
      return;
    }

    window.benchmarkUI = this;

    // Button handlers
    const startBtn = document.getElementById('startBenchmark');
    const pauseBtn = document.getElementById('pauseBenchmark');
    const stopBtn = document.getElementById('stopBenchmark');
    const exportBtn = document.getElementById('exportResults');
    const exportCSVBtn = document.getElementById('exportCSVReport');
    const exportHTMLBtn = document.getElementById('exportHTMLReport');
    const dynamicToolsBtn = document.getElementById('viewDynamicToolsStats');
    const exportLLMBtn = document.getElementById('exportLLMInteractions');
    const testBtn = document.getElementById('testManualDialog');
    const browseBtn = document.getElementById('browseDirectoryBtn');

    if (startBtn) startBtn.onclick = () => this.startMainWindowBenchmark();
    if (pauseBtn) pauseBtn.onclick = () => this.togglePauseMainWindowBenchmark();
    if (stopBtn) stopBtn.onclick = () => this.stopMainWindowBenchmark();
    if (exportBtn) exportBtn.onclick = () => this.exportMainWindowResults();
    if (exportCSVBtn) exportCSVBtn.onclick = () => this.exportMainWindowCSV();
    if (exportHTMLBtn) exportHTMLBtn.onclick = () => this.exportMainWindowHTMLReport();
    if (dynamicToolsBtn) dynamicToolsBtn.onclick = () => this.showDynamicToolsStats();
    if (exportLLMBtn) exportLLMBtn.onclick = () => this.exportDetailedLLMInteractions();
    if (testBtn) testBtn.onclick = () => this.triggerTestManualDialog();
    if (browseBtn) browseBtn.onclick = () => this.browseDefaultDirectory();

    // Wire dependent configuration option toggles
    this.setupOptionDependencies();

    // Setup drag functionality for the title bar
    this.setupDragFunctionality();

    // Add manual test interaction handlers
    this.setupManualTestHandlers();

    // Initialize default directory field
    this.initializeDefaultDirectory();

    // Setup Test Selection modal handlers
    this.setupTestSelectionHandlers();

    // Sync button enabled states
    this.syncResultActionButtons();
    this.syncRunControlButtons();

    // Make Test Selection Modal resizable and draggable
    if (window.modalDragManager) {
      window.modalDragManager.makeDraggable('#testSelectionModal');
    }
    if (window.resizableModalManager) {
      window.resizableModalManager.makeResizable('#testSelectionModal');
      console.log('📐 Test Selection Modal registered with ResizableModalManager');
    }

    // Mark handlers as setup to prevent duplicates
    this.handlersSetup = true;
    console.log('✅ Event handlers setup complete (no duplicates)');
  }

  /**
   * Keep dependent checkbox options in sync so inactive sub-options are clearly disabled.
   */
  setupOptionDependencies() {
    const generateReportCb = document.getElementById('generateReport');
    const includeChartsCb = document.getElementById('includeCharts');
    const includeRawDataCb = document.getElementById('includeRawData');
    const includeLLMCb = document.getElementById('includeLLMInteractions');
    const failedOnlyCb = document.getElementById('llmInteractionsFailedOnly');

    const syncReportDependents = () => {
      const enabled = generateReportCb ? generateReportCb.checked : true;
      [includeChartsCb, includeRawDataCb].forEach(cb => {
        if (!cb) return;
        cb.disabled = !enabled;
        cb.closest('.form-item')?.classList.toggle('is-disabled', !enabled);
      });
    };

    const syncLLMDependents = () => {
      const enabled = includeLLMCb ? includeLLMCb.checked : true;
      if (failedOnlyCb) {
        failedOnlyCb.disabled = !enabled;
        if (!enabled) failedOnlyCb.checked = false;
        failedOnlyCb.closest('.form-item')?.classList.toggle('is-disabled', !enabled);
      }
    };

    generateReportCb?.addEventListener('change', syncReportDependents);
    includeLLMCb?.addEventListener('change', syncLLMDependents);
    syncReportDependents();
    syncLLMDependents();
  }

  /**
   * Enable or disable result export & inspection buttons based on whether results exist.
   */
  syncResultActionButtons() {
    const hasResults = Boolean(this.currentResults);
    const ids = ['exportResults', 'exportCSVReport', 'exportHTMLReport', 'exportLLMInteractions'];
    ids.forEach(id => {
      const btn = document.getElementById(id);
      if (btn) btn.disabled = !hasResults;
    });
    this.setDynamicToolsStatsButtonEnabled(hasResults);
  }

  /**
   * Sync Start / Pause / Resume / Stop button states with framework & UI state.
   */
  syncRunControlButtons() {
    const startBtn = document.getElementById('startBenchmark');
    const pauseBtn = document.getElementById('pauseBenchmark');
    const stopBtn = document.getElementById('stopBenchmark');
    const isRunning = Boolean(this.isRunning || this.framework?.isRunning);
    const isPaused = Boolean(this.framework?.isPaused);

    if (startBtn) startBtn.disabled = isRunning;
    if (stopBtn) stopBtn.disabled = !isRunning;
    if (pauseBtn) {
      pauseBtn.disabled = !isRunning;
      const icon = pauseBtn.querySelector('.pause-icon');
      if (icon) icon.textContent = isPaused ? '▶️' : '⏸️';
      this.setMessage(pauseBtn.querySelector('.pause-label'), isPaused ? 'Resume' : 'Pause');
      this.setMessage(pauseBtn, isPaused ? 'Resume benchmark execution' : 'Pause before the next test', {}, 'title');
    }
  }

  /**
   * Setup handlers for individual test selection modal
   */
  setupTestSelectionHandlers() {
    this.selectedTests = this.selectedTests || {};
    const modal = document.getElementById('testSelectionModal');
    const searchInput = document.getElementById('testSelectionSearch');

    // Add click event for configure buttons
    document.querySelectorAll('.configure-tests-btn').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        const suiteId = btn.getAttribute('data-suite');
        this.openTestSelectionModal(suiteId);
      });
    });

    // Close button & backdrop click
    const closeModal = () => {
      if (modal) modal.style.display = 'none';
    };
    document.getElementById('closeTestSelectionBtn')?.addEventListener('click', closeModal);
    modal?.addEventListener('click', e => {
      if (e.target === modal) closeModal();
    });
    this._testSelectionKeydownHandler = e => {
      if (e.key === 'Escape' && modal && modal.style.display !== 'none') {
        closeModal();
      }
    };
    document.addEventListener('keydown', this._testSelectionKeydownHandler);

    // Live search filtering
    searchInput?.addEventListener('input', () => {
      const query = searchInput.value.trim().toLowerCase();
      document.querySelectorAll('#testSelectionList label[data-search-text]').forEach(label => {
        const haystack = label.getAttribute('data-search-text') || '';
        label.style.display = !query || haystack.includes(query) ? 'flex' : 'none';
      });
      this.updateTestSelectionCount();
    });

    // Select All / Deselect All (applies to currently visible items)
    document.getElementById('selectAllTestsBtn')?.addEventListener('click', () => {
      document.querySelectorAll('#testSelectionList label').forEach(label => {
        if (label.style.display !== 'none') {
          const cb = label.querySelector('input[type="checkbox"]');
          if (cb) cb.checked = true;
        }
      });
      this.updateTestSelectionCount();
    });
    document.getElementById('deselectAllTestsBtn')?.addEventListener('click', () => {
      document.querySelectorAll('#testSelectionList label').forEach(label => {
        if (label.style.display !== 'none') {
          const cb = label.querySelector('input[type="checkbox"]');
          if (cb) cb.checked = false;
        }
      });
      this.updateTestSelectionCount();
    });

    // Save button
    document.getElementById('saveTestSelectionBtn')?.addEventListener('click', () => {
      const suiteId = modal?.getAttribute('data-current-suite');
      if (suiteId) {
        const checkboxes = Array.from(document.querySelectorAll('#testSelectionList input[type="checkbox"]'));
        const checkedIds = checkboxes.filter(cb => cb.checked).map(cb => cb.value);
        const allChecked = checkedIds.length === checkboxes.length;

        if (allChecked) {
          delete this.selectedTests[suiteId]; // Use default (all tests)
        } else {
          this.selectedTests[suiteId] = checkedIds;
        }

        // Sync parent suite checkbox when user selects 0 or re-selects tests
        const suiteCheckbox = document.getElementById(`suite-${suiteId}`);
        if (suiteCheckbox) {
          suiteCheckbox.checked = checkedIds.length > 0;
        }

        // Update count text
        const total = checkboxes.length;
        const selected = checkedIds.length;
        const countSpan = document.getElementById(`count-${suiteId}`);
        this.setSuiteCount(countSpan, selected, total);
      }
      closeModal();
    });
  }

  updateTestSelectionCount() {
    const allCheckboxes = document.querySelectorAll('#testSelectionList input[type="checkbox"]');
    const selected = document.querySelectorAll('#testSelectionList input[type="checkbox"]:checked').length;
    const countSpan = document.getElementById('testSelectionCount');
    this.setMessage(countSpan, '{{selected}}/{{total}} selected', { selected, total: allCheckboxes.length });
  }

  setSuiteCount(element, selected, total) {
    this.setMessage(element, selected < total ? '({{selected}}/{{total}} tests)' : '({{total}} tests)', {
      selected,
      total,
    });
  }

  openTestSelectionModal(suiteId) {
    const modal = document.getElementById('testSelectionModal');
    const titleSuite = document.getElementById('testSelectionSuite');
    const list = document.getElementById('testSelectionList');
    const searchInput = document.getElementById('testSelectionSearch');

    if (!modal || !titleSuite || !list || !this.framework || !this.framework.testSuites) return;

    const suite = this.framework.testSuites.get(suiteId);
    if (!suite) return;

    modal.setAttribute('data-current-suite', suiteId);
    this.setSuiteLabel(titleSuite.firstElementChild, suiteId);
    titleSuite.hidden = false;
    if (searchInput) searchInput.value = '';

    // Generate checkboxes
    const tests = suite.getTests();
    const currentSelection = this.selectedTests[suiteId];

    list.innerHTML = '';
    tests.forEach(test => {
      const isChecked = currentSelection ? currentSelection.includes(test.id) : true;
      const desc = test.description || test.name || test.id;

      const item = document.createElement('label');
      item.style.cssText =
        'display: flex; align-items: flex-start; gap: 8px; cursor: pointer; padding: 8px; background: var(--bg-secondary, #f8f9fa); color: var(--text-primary, #1f2937); border: 1px solid var(--border-color, #e5e7eb); border-radius: 6px;';
      item.setAttribute(
        'data-search-text',
        `${test.number || ''} ${test.id || ''} ${test.name || ''} ${desc || ''}`.toLowerCase()
      );

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.value = test.id;
      checkbox.checked = isChecked;
      checkbox.style.marginTop = '4px';
      checkbox.addEventListener('change', () => this.updateTestSelectionCount());

      const textDiv = document.createElement('div');
      const strong = document.createElement('strong');
      strong.style.cssText = 'display: block; font-size: 13px; color: var(--text-primary, #1f2937);';
      strong.textContent = this.formatTestLabel(test, test.id);
      const descSpan = document.createElement('span');
      descSpan.style.cssText = 'font-size: 11px; color: var(--text-secondary, #666);';
      descSpan.textContent = desc;
      textDiv.appendChild(strong);
      textDiv.appendChild(descSpan);

      item.appendChild(checkbox);
      item.appendChild(textDiv);
      list.appendChild(item);
    });

    this.updateTestSelectionCount();
    modal.style.display = 'flex';
  }

  /**
   * Setup drag functionality for moving the benchmark interface
   */
  setupDragFunctionality() {
    const header = document.getElementById('benchmarkHeader');
    const container = header?.closest('.benchmark-container');

    if (!header || !container) return;

    // Remove any previously registered document-level drag handlers
    if (this._dragMouseMoveHandler) {
      document.removeEventListener('mousemove', this._dragMouseMoveHandler);
    }
    if (this._dragMouseUpHandler) {
      document.removeEventListener('mouseup', this._dragMouseUpHandler);
    }

    let isDragging = false;
    let startX;
    let startY;
    let startLeft;
    let startTop;

    // Add draggable cursor style
    header.style.cursor = 'move';

    header.addEventListener('mousedown', e => {
      // Only start dragging if clicking directly on header (not controls)
      if (e.target.closest('.header-controls')) return;

      isDragging = true;
      startX = e.clientX;
      startY = e.clientY;

      // Get current position of container
      const rect = container.getBoundingClientRect();
      startLeft = rect.left;
      startTop = rect.top;

      // CRITICAL: Boost z-index for dragging to stay above main tabs
      const benchmarkInterface = document.getElementById('benchmarkInterface');
      if (benchmarkInterface) {
        benchmarkInterface.style.zIndex = '99999999'; // Ultra-high z-index during dragging
      }
      container.style.zIndex = '99999999'; // Ultra-high z-index for container

      // Change container positioning to absolute for dragging
      container.style.position = 'absolute';
      container.style.left = startLeft + 'px';
      container.style.top = startTop + 'px';
      container.style.margin = '0';
      container.style.transform = 'none';

      // Add dragging class for visual feedback
      header.classList.add('dragging');

      e.preventDefault();
    });

    this._dragMouseMoveHandler = e => {
      if (!isDragging) return;

      const deltaX = e.clientX - startX;
      const deltaY = e.clientY - startY;

      const newLeft = startLeft + deltaX;
      const newTop = startTop + deltaY;

      // Ensure the interface stays within viewport bounds
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;
      const containerWidth = container.offsetWidth;
      const containerHeight = container.offsetHeight;

      const boundedLeft = Math.max(0, Math.min(newLeft, viewportWidth - containerWidth));
      const boundedTop = Math.max(0, Math.min(newTop, viewportHeight - containerHeight));

      container.style.left = boundedLeft + 'px';
      container.style.top = boundedTop + 'px';
    };

    this._dragMouseUpHandler = () => {
      if (isDragging) {
        isDragging = false;
        header.classList.remove('dragging');

        // Restore normal z-index after dragging
        const benchmarkInterface = document.getElementById('benchmarkInterface');
        if (benchmarkInterface) {
          benchmarkInterface.style.zIndex = '9999999'; // Back to normal maximum z-index
        }
        container.style.zIndex = ''; // Remove inline z-index, let CSS take over
      }
    };

    document.addEventListener('mousemove', this._dragMouseMoveHandler);
    document.addEventListener('mouseup', this._dragMouseUpHandler);

    // Add CSS styles for dragging state (prevent duplicates)
    const existingDragStyle = document.getElementById('benchmark-drag-styles');
    if (!existingDragStyle) {
      const style = document.createElement('style');
      style.id = 'benchmark-drag-styles'; // Add ID to prevent duplicates
      style.textContent = `
            @scope (#benchmarkInterface) {
                .benchmark-header.dragging {
                    cursor: grabbing !important;
                    user-select: none;
                }
                
                .benchmark-header:hover {
                    background: rgba(var(--primary-rgb), 0.05);
                }
                
                /* Enhanced z-index during dragging to stay above main tabs */
                .benchmark-header.dragging .benchmark-container,
                .benchmark-header.dragging ~ * {
                    z-index: 99999999 !important; /* ULTRA-HIGH z-index during dragging */
                }
                
                /* Ensure entire interface has maximum z-index during drag */
                :scope:has(.benchmark-header.dragging) {
                    z-index: 99999999 !important; /* ULTRA-HIGH z-index during dragging */
                }
            }
            `;
      document.head.appendChild(style);
    }
  }

  /**
   * Setup handlers for manual test interactions
   */
  setupManualTestHandlers() {
    console.log('🔍 Setting up manual test handlers...');

    // Remove existing event listeners to prevent duplicates
    if (this.manualTestRequiredHandler) {
      document.removeEventListener('manualTestRequired', this.manualTestRequiredHandler);
    }
    if (this.manualTestCompletedHandler) {
      document.removeEventListener('manualTestCompleted', this.manualTestCompletedHandler);
    }

    // Create bound handlers
    this.manualTestRequiredHandler = event => {
      console.log('📝 Manual test required event received:', event.detail);
      this.handleManualTest(event.detail);
    };

    this.manualTestCompletedHandler = event => {
      console.log('✅ Manual test completed event received:', event.detail);
      this.handleManualTestCompletion(event.detail);
    };

    // Listen for manual test events
    document.addEventListener('manualTestRequired', this.manualTestRequiredHandler);

    // Listen for manual test completion
    document.addEventListener('manualTestCompleted', this.manualTestCompletedHandler);

    console.log('✅ Manual test handlers setup complete');
  }

  /**
   * Normalize a directory path consistently across platforms.
   */
  normalizeDirectoryValue(dirPath) {
    const trimmed = String(dirPath || '').trim();
    if (!trimmed) return '';
    if (trimmed.endsWith('/') || trimmed.endsWith('\\')) return trimmed;
    const sep = trimmed.includes('\\') && !trimmed.includes('/') ? '\\' : '/';
    return trimmed + sep;
  }

  /**
   * Initialize default directory field with saved value
   */
  initializeDefaultDirectory() {
    const directoryInput = document.getElementById('defaultFileDirectory');
    if (directoryInput) {
      const savedDirectory = this.loadDefaultDirectory();
      directoryInput.value = savedDirectory;

      // Add change event listener to save automatically
      directoryInput.addEventListener('change', e => {
        const newPath = e.target.value.trim();
        const normalizedPath = this.normalizeDirectoryValue(newPath);
        e.target.value = normalizedPath;
        this.saveDefaultDirectory(normalizedPath);
      });

      console.log('📁 Default directory initialized:', savedDirectory || '(current working directory)');
    }
  }

  /**
   * Browse for default directory
   */
  async browseDefaultDirectory() {
    console.log('📁 Opening directory browser...');

    try {
      // Try to use Electron's IPC for directory selection
      if (window.electronAPI && window.electronAPI.showDirectoryDialog) {
        console.log('🔌 Using Electron IPC for directory dialog...');
        const currentDir = this.getDefaultDirectory() || undefined;

        const result = await window.electronAPI.showDirectoryDialog({
          title: this.message('Select Default File Directory'),
          defaultPath: currentDir,
          properties: ['openDirectory'],
        });

        if (result && !result.canceled && result.filePaths && result.filePaths.length > 0) {
          const selectedPath = result.filePaths[0];
          const directoryInput = document.getElementById('defaultFileDirectory');
          if (directoryInput) {
            const normalizedPath = this.normalizeDirectoryValue(selectedPath);
            directoryInput.value = normalizedPath;

            // Save to configuration
            this.saveDefaultDirectory(normalizedPath);

            console.log('✅ Default directory updated via IPC:', normalizedPath);
            return;
          }
        }
        // User explicitly cancelled the native dialog — do not pop up a second fallback dialog
        if (result && result.canceled) {
          return;
        }
      }

      // Fallback: Show custom input dialog using DOM
      this.showCustomDirectoryDialog();
    } catch (error) {
      console.error('❌ Failed to browse directory:', error);

      // Final fallback: Show custom input dialog
      this.showCustomDirectoryDialog();
    }
  }

  /**
   * Show custom directory input dialog using DOM
   */
  showCustomDirectoryDialog() {
    console.log('📝 Showing custom directory input dialog...');

    // Create custom dialog overlay
    const dialogOverlay = document.createElement('div');
    dialogOverlay.style.cssText = `
            position: fixed;
            top: 0;
            left: 0;
            width: 100vw;
            height: 100vh;
            background: rgba(0, 0, 0, 0.7);
            z-index: 99999999;
            display: flex;
            align-items: center;
            justify-content: center;
        `;

    const currentValue = document.getElementById('defaultFileDirectory')?.value || this.loadDefaultDirectory() || '';

    dialogOverlay.innerHTML = `
            <div style="
                background: var(--bg-primary, white);
                color: var(--text-primary, #2c3e50);
                padding: 30px;
                border-radius: 12px;
                box-shadow: 0 10px 30px rgba(0,0,0,0.3);
                max-width: 600px;
                width: 90%;
                font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif;
            ">
                <h3 style="margin: 0 0 20px 0; color: var(--text-primary, #2c3e50); font-size: 18px; font-weight: 600;" data-i18n-copy>
                    📁 Set Default File Directory
                </h3>
                <p style="margin: 0 0 15px 0; color: var(--text-secondary, #6c757d); font-size: 14px;" data-i18n-copy>
                    Enter the path to your default directory for benchmark file operations (leave empty to keep current working directory):
                </p>
                <input type="text" id="customDirectoryInput" value="${this.escapeHtml(currentValue).replace(/"/g, '&quot;')}" style="
                    width: 100%;
                    padding: 12px;
                    border: 2px solid var(--border-color, #e1e8ed);
                    background: var(--bg-secondary, white);
                    color: var(--text-primary, #1f2937);
                    border-radius: 6px;
                    font-size: 14px;
                    font-family: monospace;
                    margin-bottom: 20px;
                    box-sizing: border-box;
                ">
                <div style="display: flex; gap: 10px; justify-content: flex-end;">
                    <button id="cancelDirectoryDialog" style="
                        padding: 10px 20px;
                        border: 2px solid var(--border-color, #6c757d);
                        background: transparent;
                        color: var(--text-secondary, #6c757d);
                        border-radius: 6px;
                        cursor: pointer;
                        font-size: 14px;
                        font-weight: 500;
                    " data-i18n-copy>Cancel</button>
                    <button id="confirmDirectoryDialog" style="
                        padding: 10px 20px;
                        border: 2px solid var(--primary-color, #3498db);
                        background: var(--primary-color, #3498db);
                        color: white;
                        border-radius: 6px;
                        cursor: pointer;
                        font-size: 14px;
                        font-weight: 500;
                    " data-i18n-copy>Confirm</button>
                </div>
            </div>
        `;

    document.body.appendChild(dialogOverlay);
    window.i18nManager?.observeDOM(dialogOverlay);

    // Focus the input
    const input = document.getElementById('customDirectoryInput');
    input.focus();
    input.select();

    // Handle dialog actions
    const handleConfirm = () => {
      const newPath = input.value.trim();
      const directoryInput = document.getElementById('defaultFileDirectory');
      const normalizedPath = this.normalizeDirectoryValue(newPath);
      if (directoryInput) {
        directoryInput.value = normalizedPath;
      }
      this.saveDefaultDirectory(normalizedPath);
      console.log('✅ Default directory updated via custom dialog:', normalizedPath || '(empty)');
      if (dialogOverlay.parentNode) document.body.removeChild(dialogOverlay);
    };

    const handleCancel = () => {
      if (dialogOverlay.parentNode) document.body.removeChild(dialogOverlay);
    };

    // Event listeners
    document.getElementById('confirmDirectoryDialog').onclick = handleConfirm;
    document.getElementById('cancelDirectoryDialog').onclick = handleCancel;

    // Handle Enter key
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        handleConfirm();
      } else if (e.key === 'Escape') {
        handleCancel();
      }
    });

    // Handle click outside to close
    dialogOverlay.addEventListener('click', e => {
      if (e.target === dialogOverlay) {
        handleCancel();
      }
    });
  }

  /**
   * Save default directory to configuration
   */
  saveDefaultDirectory(directoryPath) {
    try {
      // Save to localStorage as fallback
      if (directoryPath) {
        localStorage.setItem('benchmarkDefaultDirectory', directoryPath);
      } else {
        localStorage.removeItem('benchmarkDefaultDirectory');
      }

      // Try to save to app configuration if available
      if (window.configManager) {
        window.configManager.set('benchmark.defaultDirectory', directoryPath);
        if (typeof window.configManager.saveConfig === 'function') {
          window.configManager.saveConfig();
        }
      }

      console.log('💾 Default directory saved to configuration:', directoryPath || '(cleared)');
    } catch (error) {
      console.error('❌ Failed to save default directory:', error);
    }
  }

  /**
   * Load default directory from configuration
   */
  loadDefaultDirectory() {
    try {
      // Try to load from app configuration first
      if (window.configManager) {
        const configPath = window.configManager.get('benchmark.defaultDirectory');
        if (configPath) {
          return configPath;
        }
      }

      // Fallback to localStorage
      const storedPath = localStorage.getItem('benchmarkDefaultDirectory');
      if (storedPath) {
        return storedPath;
      }

      // Fall back to ChatManager's current working directory if set
      const activeWorkingDir = this.framework?.chatManager?.currentWorkingDirectory;
      if (activeWorkingDir) {
        return this.normalizeDirectoryValue(activeWorkingDir);
      }

      return '';
    } catch (error) {
      console.error('❌ Failed to load default directory:', error);
      return '';
    }
  }

  /**
   * Get current default directory setting
   */
  getDefaultDirectory() {
    const directoryInput = document.getElementById('defaultFileDirectory');
    if (directoryInput) {
      return directoryInput.value.trim();
    }
    return this.loadDefaultDirectory();
  }

  /**
   * Trigger a manual test (for testing the dialog system)
   */
  triggerTestManualDialog() {
    console.log('🧪 Triggering test manual dialog...');

    const testData = {
      testId: 'test_manual_01',
      testName: 'Test Manual Dialog',
      category: 'navigation',
      complexity: 'simple',
      instruction:
        'This is a test manual dialog. Please verify that this dialog appears correctly and all interactive elements work as expected.',
      expectedResult: {
        tool_name: 'test_function',
        parameters: {
          test: true,
        },
      },
      maxScore: 5,
      manualVerification:
        'Please verify: 1) This dialog appears correctly, 2) All buttons are clickable, 3) The interface is user-friendly, 4) You can interact with verification items.',
    };

    // Dispatch manual test event
    document.dispatchEvent(
      new CustomEvent('manualTestRequired', {
        detail: testData,
      })
    );
  }

  /**
   * Handle manual test execution with user interaction
   */
  async handleManualTest(testData) {
    console.log('🔍 Manual test required:', testData.testName);

    // Check if another manual test is already running
    if (this.manualTestLock) {
      console.warn('⚠️ Another manual test is already running, waiting...');

      // Wait for the current manual test to complete
      while (this.manualTestLock) {
        await new Promise(resolve => setTimeout(resolve, 500));
      }
    }

    // Set lock to prevent concurrent manual tests
    this.manualTestLock = true;
    this.activeManualTestId = testData.testId;
    console.log('🔒 Manual test lock acquired for:', testData.testId);

    try {
      // Create manual test dialog
      const dialog = this.createManualTestDialog(testData);
      document.body.appendChild(dialog);

      // Show the dialog with animation
      dialog.style.display = 'block';
      dialog.style.opacity = '0';
      dialog.offsetHeight; // Force reflow
      dialog.style.transition = 'opacity 0.3s ease';
      dialog.style.opacity = '1';

      console.log('✨ Manual test dialog displayed for:', testData.testName);

      // Return a promise that resolves when user completes the test
      return new Promise(resolve => {
        // Store resolve function globally for access from onclick handlers
        window[`resolveManualTest_${testData.testId}`] = resultData => {
          console.log('📝 Manual test completed, resolving promise:', resultData);

          // Release the lock
          this.manualTestLock = false;
          if (this.activeManualTestId === testData.testId) {
            this.activeManualTestId = null;
          }
          console.log('🔓 Manual test lock released for:', testData.testId);

          resolve(resultData);
        };

        console.log('⏳ Waiting for user to complete manual test:', testData.testId);
      });
    } catch (error) {
      // Release lock on error
      this.manualTestLock = false;
      this.activeManualTestId = null;
      console.error('❌ Error creating manual test dialog:', error);
      throw error;
    }
  }

  /**
   * Cancel any active manual test dialog when benchmark execution is stopped.
   */
  cancelActiveManualTest() {
    const testId = this.activeManualTestId;
    if (!testId) return;
    const dialog = document.getElementById(`manual-test-${testId}`);
    if (dialog) {
      dialog.remove();
    }
    const resolveFunction = window[`resolveManualTest_${testId}`];
    if (resolveFunction) {
      delete window[`resolveManualTest_${testId}`];
      resolveFunction({
        testId,
        result: 'cancelled',
        manualScore: 0,
        automaticScore: 0,
        verificationCompletion: 0,
        completedVerifications: 0,
        totalVerifications: 0,
        timestamp: new Date().toISOString(),
        scoringMethod: 'cancelled',
        verificationDetails: [],
      });
    } else {
      this.manualTestLock = false;
      this.activeManualTestId = null;
    }
  }

  /**
   * Build `<option>` HTML for the manual score select so every auto-computed
   * integer score is guaranteed to be a valid selectable value (no NaN).
   */
  buildManualScoreOptions(maxScore) {
    const safeMax = Math.max(1, Math.round(Number(maxScore) || 5));
    const options = [];
    if (safeMax <= 20) {
      for (let score = safeMax; score >= 0; score--) {
        const label =
          score === safeMax
            ? `Full Score (${score} pts)`
            : score === 0
              ? 'Failed (0 pts)'
              : `${score} / ${safeMax} pts`;
        options.push(`<option value="${score}">${label}</option>`);
      }
      return options.join('');
    }

    const candidates = [
      { value: safeMax, label: `Full Score (${safeMax} pts)` },
      { value: Math.floor(safeMax * 0.75), label: `Good (${Math.floor(safeMax * 0.75)} pts)` },
      { value: Math.floor(safeMax * 0.5), label: `Partial (${Math.floor(safeMax * 0.5)} pts)` },
      { value: Math.floor(safeMax * 0.25), label: `Minimal (${Math.floor(safeMax * 0.25)} pts)` },
      { value: 0, label: 'Failed (0 pts)' },
    ];
    const seen = new Set();
    return candidates
      .filter(c => {
        if (seen.has(c.value)) return false;
        seen.add(c.value);
        return true;
      })
      .map(c => `<option value="${c.value}">${c.label}</option>`)
      .join('');
  }

  /**
   * Create interactive dialog for manual tests with automatic scoring
   */
  createManualTestDialog(testData) {
    const dialog = document.createElement('div');
    dialog.className = 'manual-test-dialog';
    dialog.id = `manual-test-${testData.testId}`;

    // Parse verification items and assign scores
    const verificationItems = this.parseVerificationItems(testData.manualVerification);

    // CRITICAL FIX: Ensure full score is achievable when all items are checked
    // Distribute maxScore across items, with any remainder going to bonus
    const itemScore = verificationItems.length > 0 ? Math.floor(testData.maxScore / verificationItems.length) : 0;
    const bonusScore = testData.maxScore - itemScore * verificationItems.length; // Remainder as bonus

    console.log(`🎯 [Manual Test Dialog] Scoring setup for ${testData.testId}:`, {
      maxScore: testData.maxScore,
      verificationItems: verificationItems.length,
      itemScore,
      bonusScore,
      maxPossible: itemScore * verificationItems.length + bonusScore,
    });

    dialog.innerHTML = `
            <style>
            @scope {
                :scope {
                    position: fixed;
                    top: 50px;
                    right: 50px;
                    width: auto;
                    height: auto;
                    background: transparent;
                    display: none;
                    z-index: 999999;
                    pointer-events: none;
                }
                
                .manual-test-content {
                    background: white;
                    border-radius: 15px;
                    padding: 30px;
                    max-width: 500px;
                    width: auto;
                    max-height: 80vh;
                    overflow-y: auto;
                    box-shadow: 0 20px 60px rgba(0, 0, 0, 0.4);
                    border: 3px solid #3498db;
                    animation: benchmark-manual-test-appear 0.3s ease;
                    pointer-events: all;
                    position: relative;
                }
                
                @keyframes benchmark-manual-test-appear {
                    from {
                        opacity: 0;
                        transform: scale(0.8) translateY(-50px);
                    }
                    to {
                        opacity: 1;
                        transform: scale(1) translateY(0);
                    }
                }
                
                .manual-test-header {
                    border-bottom: 2px solid #3498db;
                    padding-bottom: 15px;
                    margin-bottom: 20px;
                }
                
                .manual-test-title {
                    font-size: 24px;
                    font-weight: 700;
                    color: #2c3e50;
                    margin: 0 0 10px 0;
                    display: flex;
                    align-items: center;
                    gap: 10px;
                }
                
                .test-category {
                    background: #3498db;
                    color: white;
                    padding: 4px 12px;
                    border-radius: 20px;
                    font-size: 12px;
                    font-weight: 600;
                    text-transform: uppercase;
                }
                
                .test-complexity {
                    background: ${testData.complexity === 'simple' ? '#27ae60' : '#e74c3c'};
                    color: white;
                    padding: 4px 12px;
                    border-radius: 20px;
                    font-size: 12px;
                    font-weight: 600;
                    text-transform: uppercase;
                }
                
                .manual-test-instruction {
                    background: #f8f9fa;
                    border-left: 4px solid #3498db;
                    padding: 20px;
                    margin: 20px 0;
                    border-radius: 8px;
                }
                
                .manual-test-instruction h4 {
                    margin: 0 0 10px 0;
                    color: #2c3e50;
                    font-size: 18px;
                }
                
                .manual-test-instruction p {
                    margin: 0;
                    font-size: 16px;
                    line-height: 1.5;
                    color: #34495e;
                }
                
                .llm-response-section {
                    background: #f0f9ff;
                    border-left: 4px solid #0ea5e9;
                    padding: 20px;
                    margin: 20px 0;
                    border-radius: 8px;
                }
                
                .llm-response-section h4 {
                    margin: 0 0 15px 0;
                    color: #0c4a6e;
                    font-size: 18px;
                    display: flex;
                    align-items: center;
                    gap: 8px;
                }
                
                .llm-response-content {
                    background: white;
                    border: 1px solid #bae6fd;
                    border-radius: 6px;
                    padding: 15px;
                    max-height: 300px;
                    overflow-y: auto;
                }
                
                .llm-response-content pre {
                    margin: 0;
                    white-space: pre-wrap;
                    word-break: break-word;
                    font-size: 14px;
                    line-height: 1.4;
                    color: #1e293b;
                    font-family: 'Monaco', 'Menlo', 'Ubuntu Mono', monospace;
                }
                
                .verification-checklist {
                    background: #fff3cd;
                    border: 1px solid #ffeaa7;
                    border-radius: 8px;
                    padding: 20px;
                    margin: 20px 0;
                }
                
                .verification-checklist h4 {
                    margin: 0 0 15px 0;
                    color: #856404;
                    font-size: 16px;
                    display: flex;
                    align-items: center;
                    gap: 8px;
                }
                
                .checklist-items {
                    list-style: none;
                    padding: 0;
                    margin: 0;
                }
                
                .checklist-item {
                    display: flex;
                    align-items: flex-start;
                    gap: 10px;
                    margin-bottom: 10px;
                    padding: 8px;
                    border-radius: 4px;
                    transition: background 0.2s;
                }
                
                .checklist-item:hover {
                    background: rgba(255, 235, 59, 0.1);
                }
                
                .checklist-item input[type="checkbox"] {
                    margin-top: 2px;
                    width: 18px;
                    height: 18px;
                    accent-color: #f39c12;
                }
                
                .checklist-item label {
                    flex: 1;
                    cursor: pointer;
                    line-height: 1.4;
                    color: #5d4e75;
                }
                
                .item-score {
                    font-size: 11px;
                    color: #6c757d;
                    font-weight: normal;
                    margin-left: 5px;
                }
                
                .auto-score-display {
                    border: 2px solid #28a745;
                    color: #155724;
                    font-weight: bold;
                }
                
                .verification-checklist {
                    transition: all 0.3s ease;
                    border-left: 4px solid #3498db;
                    padding-left: 15px;
                }
                
                .test-actions {
                    display: flex;
                    justify-content: space-between;
                    align-items: center;
                    margin-top: 30px;
                    padding-top: 20px;
                    border-top: 1px solid #dee2e6;
                }
                
                .test-score-input {
                    display: flex;
                    align-items: center;
                    gap: 15px;
                }
                
                .test-score-input label {
                    font-weight: 600;
                    color: #495057;
                }
                
                .test-score-input select {
                    padding: 8px 12px;
                    border: 2px solid #ced4da;
                    border-radius: 6px;
                    font-size: 14px;
                    background: white;
                    min-width: 120px;
                }
                
                .test-action-buttons {
                    display: flex;
                    gap: 10px;
                }
                
                .btn-manual-test {
                    padding: 10px 20px;
                    border: none;
                    border-radius: 6px;
                    font-size: 14px;
                    font-weight: 600;
                    cursor: pointer;
                    transition: all 0.2s;
                    display: flex;
                    align-items: center;
                    gap: 8px;
                }
                
                .btn-manual-test:hover {
                    transform: translateY(-1px);
                }
                
                .btn-pass {
                    background: #27ae60;
                    color: white;
                }
                
                .btn-pass:hover {
                    background: #229954;
                }
                
                .btn-fail {
                    background: #e74c3c;
                    color: white;
                }
                
                .btn-fail:hover {
                    background: #c0392b;
                }
                
                .btn-skip {
                    background: #95a5a6;
                    color: white;
                }
                
                .btn-skip:hover {
                    background: #7f8c8d;
                }
                
                .expected-result {
                    background: #e8f5e8;
                    border: 1px solid #c3e6cb;
                    border-radius: 8px;
                    padding: 15px;
                    margin: 15px 0;
                }
                
                .expected-result h4 {
                    margin: 0 0 10px 0;
                    color: #155724;
                    font-size: 14px;
                    font-weight: 600;
                }
                
                .expected-result code {
                    background: #f1f3f4;
                    padding: 2px 6px;
                    border-radius: 3px;
                    font-size: 13px;
                    color: #2c3e50;
                }
            }
            </style>
            
            <div class="manual-test-content">
                <div class="manual-test-header">
                    <h2 class="manual-test-title">
                        <i class="fas fa-hand-paper"></i>
                        ${this.escapeHtml(this.formatTestLabel(testData, testData.testName))}
                        <span class="test-category">${this.escapeHtml(testData.category || 'manual')}</span>
                        <span class="test-complexity">${this.escapeHtml(testData.complexity || 'standard')}</span>
                    </h2>
                </div>
                
                <div class="manual-test-instruction">
                    <h4><i class="fas fa-play-circle"></i> Test Instruction</h4>
                    <p>${this.escapeHtml(testData.instruction || '')}</p>
                </div>
                
                ${
                  testData.llmResponse
                    ? `
                <div class="llm-response-section">
                    <h4><i class="fas fa-robot"></i> LLM Response</h4>
                    <div class="llm-response-content">
                        <pre>${this.formatLLMResponse(testData.llmResponse)}</pre>
                    </div>
                </div>
                `
                    : ''
                }
                
                ${
                  testData.expectedResult
                    ? `
                <div class="expected-result">
                    <h4><i class="fas fa-bullseye"></i> Expected Tool & Parameters</h4>
                    <p><strong>Tool:</strong> <code>${this.escapeHtml(testData.expectedResult.tool_name || 'N/A')}</code></p>
                    ${
                      testData.expectedResult.parameters
                        ? `
                    <p><strong>Parameters:</strong> <code>${this.escapeHtml(JSON.stringify(testData.expectedResult.parameters, null, 2))}</code></p>
                    `
                        : ''
                    }
                </div>
                `
                    : ''
                }
                
                ${
                  testData.manualVerification
                    ? `
                <div class="verification-checklist">
                    <h4><i class="fas fa-tasks"></i> Verification Checklist (Auto-Scoring)</h4>
                    <div class="scoring-info" style="background: #e3f2fd; border: 1px solid #90caf9; padding: 10px; border-radius: 6px; margin-bottom: 15px; font-size: 13px;">
                        <strong>Automatic Scoring:</strong> Each item = ${itemScore} pts, Completion bonus = ${bonusScore} pt, Total possible = ${testData.maxScore} pts
                    </div>
                    <ul class="checklist-items">
                        ${verificationItems
                          .map(
                            (item, index) => `
                            <li class="checklist-item">
                                <input type="checkbox" id="check-${this.escapeHtml(testData.testId)}-${index}" 
                                       data-score="${itemScore}" 
                                       onchange="window.benchmarkUI.updateAutomaticScore('${this.escapeHtml(testData.testId).replace(/'/g, "\\'")}', ${itemScore}, ${bonusScore}, ${testData.maxScore})">
                                <label for="check-${this.escapeHtml(testData.testId)}-${index}">
                                    ${this.escapeHtml(item)} <span class="item-score">(${itemScore} pts)</span>
                                </label>
                            </li>
                        `
                          )
                          .join('')}
                    </ul>
                    <div class="auto-score-display" style="margin-top: 10px; padding: 8px; background: #f8f9fa; border-radius: 4px; text-align: center;">
                        <strong>Current Score: <span id="auto-score-${this.escapeHtml(testData.testId)}">0</span> / ${testData.maxScore} pts</strong>
                    </div>
                </div>
                `
                    : ''
                }
                
                <div class="test-actions">
                    <div class="test-score-input">
                        <label for="manual-score-${this.escapeHtml(testData.testId)}">Manual Score:</label>
                        <select id="manual-score-${this.escapeHtml(testData.testId)}" data-user-overridden="false" onchange="this.dataset.userOverridden='true'">
                            ${this.buildManualScoreOptions(testData.maxScore)}
                        </select>
                    </div>
                    
                    <div class="test-action-buttons">
                        <button class="btn-manual-test btn-pass" onclick="window.benchmarkUI.completeManualTest('${this.escapeHtml(testData.testId).replace(/'/g, "\\'")}', 'pass')">
                            <i class="fas fa-check"></i> Pass
                        </button>
                        <button class="btn-manual-test btn-fail" onclick="window.benchmarkUI.completeManualTest('${this.escapeHtml(testData.testId).replace(/'/g, "\\'")}', 'fail')">
                            <i class="fas fa-times"></i> Fail
                        </button>
                        <button class="btn-manual-test btn-skip" onclick="window.benchmarkUI.completeManualTest('${this.escapeHtml(testData.testId).replace(/'/g, "\\'")}', 'skip')">
                            <i class="fas fa-forward"></i> Skip
                        </button>
                    </div>
                </div>
            </div>
        `;

    return dialog;
  }

  /**
   * Update automatic score based on checklist verification
   */
  updateAutomaticScore(testId, itemScore, bonusScore, maxScore) {
    const dialog = document.getElementById(`manual-test-${testId}`);
    if (!dialog) return;

    // Count checked items
    const checkboxes = dialog.querySelectorAll('input[type="checkbox"]');
    const checkedItems = Array.from(checkboxes).filter(cb => cb.checked).length;

    // Calculate score: (checked items * item score) + bonus if all completed
    let autoScore = checkedItems * itemScore;
    if (checkedItems === checkboxes.length && checkboxes.length > 0) {
      autoScore += bonusScore; // Completion bonus
    }

    // Cap at max score
    autoScore = Math.min(autoScore, maxScore);

    // Update display
    const scoreDisplay = document.getElementById(`auto-score-${testId}`);
    if (scoreDisplay) {
      scoreDisplay.textContent = autoScore;
    }

    // Update manual score select to match auto score; ensure an option exists so value never becomes ''/NaN
    const scoreSelect = document.getElementById(`manual-score-${testId}`);
    if (scoreSelect) {
      const scoreStr = String(autoScore);
      const hasOption = Array.from(scoreSelect.options).some(opt => opt.value === scoreStr);
      if (!hasOption) {
        const dynamicOption = document.createElement('option');
        dynamicOption.value = scoreStr;
        dynamicOption.textContent = `Checklist Score (${autoScore} pts)`;
        scoreSelect.appendChild(dynamicOption);
      }
      scoreSelect.value = scoreStr;
      scoreSelect.dataset.userOverridden = 'false';
    }

    // Visual feedback for completion
    const checklistContainer = dialog.querySelector('.verification-checklist');
    if (checklistContainer) {
      if (checkedItems === checkboxes.length && checkboxes.length > 0) {
        checklistContainer.style.borderLeft = '4px solid #27ae60';
        checklistContainer.style.background = '#f8fff8';
      } else {
        checklistContainer.style.borderLeft = '4px solid #3498db';
        checklistContainer.style.background = '#f8f9fa';
      }
    }

    console.log(
      `📊 Auto-score updated for ${testId}: ${autoScore}/${maxScore} (${checkedItems}/${checkboxes.length} items checked)`
    );
  }

  /**
   * Parse verification items from manualVerification string
   */
  /**
   * Format LLM response for display in manual dialog
   */
  formatLLMResponse(response) {
    if (!response) {
      return 'No response received from LLM';
    }

    // Handle string responses
    if (typeof response === 'string') {
      // Try to detect if it contains function calls or structured data
      if (response.includes('{') && response.includes('}')) {
        try {
          // Try to parse and pretty-print JSON
          const parsed = JSON.parse(response);
          return this.escapeHtml(JSON.stringify(parsed, null, 2));
        } catch (e) {
          // Not valid JSON, return as-is but escaped
          return this.escapeHtml(response);
        }
      }
      return this.escapeHtml(response);
    }

    // Handle object responses
    if (typeof response === 'object') {
      return this.escapeHtml(JSON.stringify(response, null, 2));
    }

    // Handle other types
    return this.escapeHtml(String(response));
  }

  /**
   * Escape HTML characters to prevent XSS
   */
  escapeHtml(text) {
    const str = String(text ?? '');
    if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
      const div = document.createElement('div');
      div.textContent = str;
      return div.innerHTML;
    }
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  parseVerificationItems(verificationText) {
    if (!verificationText) return [];

    // Remove "Please verify:" prefix if it exists
    const cleanText = String(verificationText).replace(/^Please verify:\s*/i, '');

    // Split by numbered items: "1) ", "2) " or "1. ", "2. "
    const items = cleanText.split(/(?:^|[\s,;]+)\d+[).]\s+/).filter(item => item.trim());

    // If no numbered items found, try splitting by semicolons, line breaks, or commas
    if (items.length <= 1) {
      const alternativeItems = cleanText.split(/[;\n]/).filter(item => item.trim());
      if (alternativeItems.length > 1) {
        return alternativeItems.map(item => item.trim());
      }
      const commaItems = cleanText.split(/,/).filter(item => item.trim());
      if (commaItems.length > 1) {
        return commaItems.map(item => item.trim());
      }
    }

    return items.map(item => item.replace(/[,;\s]+$/, '').trim()).filter(item => item.length > 0);
  }

  /**
   * Complete manual test with user input and automatic scoring
   */
  completeManualTest(testId, result) {
    console.log('✅ Completing manual test:', testId, 'with result:', result);

    const dialog = document.getElementById(`manual-test-${testId}`);
    if (!dialog) {
      console.error('❌ Manual test dialog not found for:', testId);
      return;
    }

    try {
      // Get verification checklist status
      const checkboxes = dialog.querySelectorAll('input[type="checkbox"]');
      const completedItems = Array.from(checkboxes).filter(cb => cb.checked).length;
      const totalItems = checkboxes.length;

      // Determine final score based on decision and select/checklist state
      const scoreSelect = document.getElementById(`manual-score-${testId}`);
      const parsedSelectScore = scoreSelect ? Number.parseInt(scoreSelect.value, 10) : NaN;
      const userOverridden = scoreSelect?.dataset?.userOverridden === 'true';
      let finalScore = Number.isFinite(parsedSelectScore) ? parsedSelectScore : 0;

      if (result === 'skip') {
        finalScore = 0;
      } else if (result === 'fail' && !userOverridden && completedItems === 0) {
        finalScore = 0;
      }

      // Calculate verification percentage
      const verificationPercentage = totalItems > 0 ? completedItems / totalItems : result === 'pass' ? 1 : 0;

      // Create result data with automatic scoring
      const resultData = {
        testId: testId,
        result: result,
        manualScore: finalScore,
        automaticScore: finalScore,
        verificationCompletion: verificationPercentage,
        completedVerifications: completedItems,
        totalVerifications: totalItems,
        timestamp: new Date().toISOString(),
        scoringMethod: userOverridden ? 'manual' : 'automatic',
        verificationDetails: Array.from(checkboxes).map(cb => ({
          item: cb.nextElementSibling?.textContent || '',
          completed: cb.checked,
          score: cb.checked ? parseInt(cb.dataset.score || '0', 10) : 0,
        })),
      };

      console.log('📊 Manual test completed with automatic scoring:', resultData);

      // Close dialog with animation
      dialog.style.transition = 'opacity 0.3s ease';
      dialog.style.opacity = '0';
      setTimeout(() => {
        dialog.remove();
      }, 300);

      // Resolve the promise if available
      const resolveFunction = window[`resolveManualTest_${testId}`];
      if (resolveFunction) {
        resolveFunction(resultData);
        delete window[`resolveManualTest_${testId}`];
      }

      // Dispatch completion event
      document.dispatchEvent(
        new CustomEvent('manualTestCompleted', {
          detail: resultData,
        })
      );

      console.log('✨ Manual test completed successfully:', resultData);
    } catch (error) {
      console.error('❌ Error completing manual test:', error);
    }
  }

  /**
   * Handle manual test completion
   */
  handleManualTestCompletion(resultData) {
    // Store result for later use
    if (!this.manualTestResults) {
      this.manualTestResults = {};
    }
    this.manualTestResults[resultData.testId] = resultData;

    // Update progress display if visible
    this.updateManualTestProgress(resultData);
  }

  /**
   * Update progress display for manual tests
   */
  updateManualTestProgress(resultData) {
    // This will be called to update any progress indicators
    // Implementation depends on how progress is displayed
    console.log('📊 Manual test progress updated:', resultData);
  }

  /**
   * Start benchmark in main window
   */
  async startMainWindowBenchmark() {
    if (this.isRunning) return;

    // Validate configuration before mutating UI state
    const options = this.getBenchmarkConfiguration();
    if (!options.suites || options.suites.length === 0) {
      alert(this.message('Please select at least one test suite before starting the benchmark.'));
      return;
    }

    if (options.testsBySuite) {
      const selectedCount = options.suites.reduce((sum, suiteId) => {
        if (Object.prototype.hasOwnProperty.call(options.testsBySuite, suiteId)) {
          return sum + options.testsBySuite[suiteId].length;
        }
        const suite = this.framework?.testSuites?.get(suiteId);
        return sum + (suite ? suite.getTestCount() : 0);
      }, 0);
      if (selectedCount === 0) {
        alert(
          this.message('No individual tests are selected in the chosen test suites. Please select at least one test.')
        );
        return;
      }
    }

    try {
      this.isRunning = true;

      // Reset progress panel counters & timers so reruns never accumulate onto prior runs
      this.resetProgressCounters();
      this.setRunState('running');

      // Update UI controls
      this.syncRunControlButtons();
      this.setDynamicToolsStatsButtonEnabled(false);
      const progressSection = document.getElementById('progressSection');
      if (progressSection) progressSection.style.display = 'block';

      // Display current model information
      this.updateModelInfo();

      // Start elapsed time updater (every second)
      this.elapsedTimeInterval = setInterval(() => {
        const elapsedTime = document.getElementById('elapsedTime');
        if (elapsedTime && this.startTime && this.isRunning) {
          elapsedTime.textContent = this.formatElapsed(Date.now() - this.startTime);
        }
        // The header timer ticks off the same interval, so a collapsed
        // interface still shows the run advancing between test callbacks.
        if (this.isRunning) this.updateHeaderStatus();
      }, 1000); // Update every second

      console.log(
        '🚀 [UI Start] Benchmark started, elapsed timer started at:',
        new Date(this.startTime).toLocaleTimeString()
      );

      console.log('🧪 Starting benchmark in main window:', options);

      // Run benchmark
      const results = await this.framework.runAllBenchmarks(options);

      this.currentResults = results;
      this.displayMainWindowResults(results);
    } catch (error) {
      console.error('❌ Benchmark failed:', error);

      // Enhanced error handling with specific LLM configuration guidance
      const errorMessage = error.message || this.message('Unknown error occurred');
      let detailedGuidance = '';

      if (errorMessage.includes('LLM not configured') || errorMessage.includes('LLM provider')) {
        const steps = [
          'Go to Settings → Model Providers',
          'Choose a provider (OpenAI, Anthropic, Google, etc.)',
          'Enter your API key',
          'Enable the provider',
          'Test the connection',
        ];
        detailedGuidance = `\n\n${this.message('Setup Steps:')}\n${steps
          .map((step, index) => `${index + 1}. ${this.message(step)}`)
          .join('\n')}`;

        // Also show in results area if available
        const resultsSection = document.getElementById('resultsSection');
        if (resultsSection) resultsSection.style.display = 'block';
        const resultsArea = document.getElementById('resultsContent');
        if (resultsArea) {
          resultsArea.innerHTML = `
                        <div style="text-align: center; padding: 40px; color: #e74c3c;">
                            <h3 data-i18n-copy>❌ LLM Configuration Required</h3>
                            <p data-i18n-copy>Please configure an LLM provider before running benchmarks.</p>
                            <div style="margin-top: 20px; padding: 15px; background: var(--bg-secondary, #f8f9fa); color: var(--text-primary, #1f2937); border-radius: 5px; text-align: left;">
                                <strong data-i18n-copy>Setup Steps:</strong><br>
                                ${steps.map((step, index) => `${index + 1}. <span data-i18n-copy>${step}</span><br>`).join('')}
                            </div>
                        </div>
                    `;
        }
      }

      alert(this.message('Benchmark failed: {{error}}', { error: errorMessage }) + detailedGuidance);
    } finally {
      this.isRunning = false;

      // A manual stop already moved the digest to 'stopped'; don't relabel it.
      if (this.runStats?.state === 'running' || this.runStats?.state === 'paused') {
        this.setRunState(this.currentResults?.stoppedByUser ? 'stopped' : 'completed');
      }

      // Clear elapsed time interval
      if (this.elapsedTimeInterval) {
        clearInterval(this.elapsedTimeInterval);
        this.elapsedTimeInterval = null;
        console.log('⏱️ [UI Stop] Elapsed timer stopped');
      }

      this.syncRunControlButtons();
      this.syncResultActionButtons();
    }
  }

  /**
   * Toggle Pause / Resume for the active main-window benchmark run
   */
  togglePauseMainWindowBenchmark() {
    if (!this.isRunning || !this.framework) return;
    if (this.framework.isPaused) {
      this.resumeMainWindowBenchmark();
    } else {
      this.pauseMainWindowBenchmark();
    }
  }

  pauseMainWindowBenchmark() {
    if (!this.isRunning || !this.framework) return;
    this.framework.pauseBenchmark();
    this.setRunState('paused');
    this.syncRunControlButtons();
  }

  resumeMainWindowBenchmark() {
    if (!this.isRunning || !this.framework) return;
    this.framework.resumeBenchmark();
    this.setRunState('running');
    this.syncRunControlButtons();
  }

  /**
   * Stop benchmark in main window
   */
  stopMainWindowBenchmark() {
    if (!this.isRunning && !this.framework?.isRunning) return;

    this.isRunning = false;
    this.setRunState('stopped');

    // Clear elapsed time interval
    if (this.elapsedTimeInterval) {
      clearInterval(this.elapsedTimeInterval);
      this.elapsedTimeInterval = null;
      console.log('⏱️ [UI Stop] Elapsed timer stopped (manual stop)');
    }

    if (this.framework) {
      this.framework.stopBenchmark();
    }

    // Update UI
    this.syncRunControlButtons();

    console.log('⏹️ Benchmark stopped in main window');
  }

  /**
   * Safe JSON serialization that handles circular references
   */
  safeJSONStringify(obj, maxDepth = 10) {
    const seen = new WeakSet();
    const depthMap = new WeakMap();

    return JSON.stringify(
      obj,
      (key, value) => {
        // Handle basic types
        if (value === null || typeof value !== 'object') {
          return value;
        }

        // Check depth to prevent infinite recursion
        const currentDepth = depthMap.get(value) || 0;
        if (currentDepth > maxDepth) {
          return '[Max Depth Reached]';
        }

        // Handle circular references
        if (seen.has(value)) {
          return '[Circular Reference]';
        }

        seen.add(value);
        depthMap.set(value, currentDepth + 1);

        // Filter out problematic properties
        if (value && typeof value === 'object') {
          const filtered = {};
          for (const [k, v] of Object.entries(value)) {
            // Skip known problematic properties
            if (
              k === 'genomeBrowser' ||
              k === 'fileManager' ||
              k === 'chatManager' ||
              k === 'configManager' ||
              k === 'framework' ||
              k === 'window' ||
              k === 'document' ||
              k === 'parent' ||
              k === 'constructor'
            ) {
              filtered[k] = '[Filtered: Circular Reference]';
            } else if (typeof v === 'function') {
              filtered[k] = '[Function]';
            } else if (v instanceof Promise) {
              filtered[k] = '[Promise]';
            } else if (v instanceof HTMLElement) {
              filtered[k] = '[DOM Element]';
            } else {
              filtered[k] = v;
            }
          }
          return filtered;
        }

        return value;
      },
      2
    );
  }

  /**
   * Helper to trigger a browser file download cleanly
   */
  triggerFileDownload(content, filename, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  /**
   * Export results from main window (JSON)
   */
  exportMainWindowResults() {
    if (!this.currentResults) {
      alert(this.message('No results to export'));
      return;
    }

    try {
      const safeJSON = this.safeJSONStringify(this.currentResults);
      const stamp = new Date().toISOString().slice(0, 19).replace(/:/g, '-');
      this.triggerFileDownload(safeJSON, `benchmark-results-${stamp}.json`, 'application/json');

      console.log('📤 Results exported from main window (JSON)');
    } catch (error) {
      console.error('Failed to export results:', error);
      alert(this.message('Failed to export results: {{error}}', { error: error.message }));
    }
  }

  /**
   * Export current benchmark results as CSV spreadsheet
   */
  exportMainWindowCSV() {
    if (!this.currentResults) {
      alert(this.message('No results to export'));
      return;
    }

    try {
      const csv = this.framework?.exportResults
        ? this.framework.exportResults('csv', { run: this.currentResults })
        : this.framework?.reportGenerator?.generateCSVReport(this.currentResults);
      if (!csv) {
        throw new Error('CSV report generator is unavailable');
      }
      const stamp = new Date().toISOString().slice(0, 19).replace(/:/g, '-');
      this.triggerFileDownload(csv, `benchmark-results-${stamp}.csv`, 'text/csv;charset=utf-8');
      console.log('📤 Results exported from main window (CSV)');
    } catch (error) {
      console.error('Failed to export CSV:', error);
      alert(this.message('Failed to export CSV: {{error}}', { error: error.message }));
    }
  }

  /**
   * Export current benchmark results as standalone HTML report
   */
  exportMainWindowHTMLReport() {
    if (!this.currentResults) {
      alert(this.message('No results to export'));
      return;
    }

    try {
      const options = {
        run: this.currentResults,
        includeCharts: document.getElementById('includeCharts')?.checked !== false,
        includeRawData: document.getElementById('includeRawData')?.checked === true,
        includeLLMInteractions: document.getElementById('includeLLMInteractions')?.checked !== false,
        llmInteractionsFailedOnly: document.getElementById('llmInteractionsFailedOnly')?.checked === true,
      };
      const html = this.framework?.exportResults
        ? this.framework.exportResults('html', options)
        : this.framework?.reportGenerator?.generateHTMLReport(this.currentResults, options);
      if (!html) {
        throw new Error('HTML report generator is unavailable');
      }
      const stamp = new Date().toISOString().slice(0, 19).replace(/:/g, '-');
      this.triggerFileDownload(html, `benchmark-report-${stamp}.html`, 'text/html;charset=utf-8');
      console.log('📤 Results exported from main window (HTML Report)');
    } catch (error) {
      console.error('Failed to export HTML report:', error);
      alert(this.message('Failed to export HTML report: {{error}}', { error: error.message }));
    }
  }

  /**
   * Export detailed LLM interaction data
   */
  exportDetailedLLMInteractions() {
    if (!this.currentResults) {
      alert(this.message('No benchmark results available to export'));
      return;
    }

    try {
      // Extract all LLM interaction data
      const failedOnly = document.getElementById('llmInteractionsFailedOnly')?.checked === true;
      const detailedInteractions = this.extractAllLLMInteractionData(this.currentResults, { failedOnly });

      if (detailedInteractions.length === 0) {
        alert(
          this.message(
            failedOnly
              ? 'No failed LLM interactions found in the latest benchmark results.'
              : 'No LLM interaction data found in the latest benchmark results.'
          )
        );
        return;
      }

      // Create comprehensive export data
      const exportData = {
        metadata: {
          exportTimestamp: new Date().toISOString(),
          benchmarkTimestamp: this.currentResults.startTime,
          totalTests: this.currentResults.overallStats?.totalTests || 0,
          totalInteractions: detailedInteractions.length,
          exportType: 'detailed_llm_interactions',
          failedOnly: failedOnly,
          version: '1.0.0',
        },

        // Summary statistics
        summary: {
          totalInteractions: detailedInteractions.length,
          successfulInteractions: detailedInteractions.filter(i => !i.analysis?.isError).length,
          failedInteractions: detailedInteractions.filter(i => i.analysis?.isError).length,
          averageResponseTime: this.calculateAverageResponseTime(detailedInteractions),
          totalConsoleLogs: detailedInteractions.reduce((sum, i) => sum + (i.detailedLogs?.totalLogs || 0), 0),
        },

        // Complete interaction data
        interactions: detailedInteractions,

        // Benchmark results for context
        benchmarkResults: this.currentResults,
      };

      // Create and download JSON file
      const jsonString = this.safeJSONStringify(exportData);
      const stamp = new Date().toISOString().slice(0, 19).replace(/:/g, '-');
      const filePrefix = failedOnly ? 'llm-interactions-failed-' : 'llm-interactions-detailed-';
      this.triggerFileDownload(jsonString, `${filePrefix}${stamp}.json`, 'application/json');

      console.log('📤 Detailed LLM interactions exported (JSON)');
    } catch (error) {
      console.error('Failed to export detailed interactions:', error);
      alert(this.message('Failed to export detailed interactions: {{error}}', { error: error.message }));
    }
  }

  /**
   * Extract all LLM interaction data from benchmark results
   * Enhanced to extract data from multiple sources including incomplete/timeout scenarios
   */
  extractAllLLMInteractionData(results, options = {}) {
    const interactions = [];

    if (results.testSuiteResults) {
      results.testSuiteResults.forEach(suite => {
        if (suite.testResults) {
          suite.testResults.forEach(test => {
            let interaction = null;

            // Primary source: dedicated llmInteractionData field
            if (test.llmInteractionData) {
              interaction = {
                ...test.llmInteractionData,
                testInfo: {
                  testId: test.testId,
                  testNumber: test.testNumber,
                  testName: test.testName,
                  suiteId: test.suiteId,
                  score: test.score,
                  success: test.success,
                  duration: test.duration,
                  status: test.status,
                },
              };
            } else if (test.llmInteractionDataSummary) {
              // Secondary source: summary from slim results (full data persisted to disk)
              interaction = {
                testId: test.llmInteractionDataSummary.testId,
                testName: test.llmInteractionDataSummary.testName,
                request: {
                  provider: test.llmInteractionDataSummary.requestProvider,
                  model: test.llmInteractionDataSummary.requestModel,
                  systemPromptLength: test.llmInteractionDataSummary.requestSystemPromptLength,
                  contextLength: test.llmInteractionDataSummary.requestContextLength,
                },
                response: {
                  responseTime: test.llmInteractionDataSummary.responseTime,
                  executionRounds: test.llmInteractionDataSummary.executionRounds,
                  tokenUsage: test.llmInteractionDataSummary.tokenUsage,
                  _summaryOnly: true,
                  _diskPath: test.llmInteractionDataSummary.diskPath,
                },
                analysis: {
                  isError: test.llmInteractionDataSummary.analysisIsError,
                  errorType: test.llmInteractionDataSummary.analysisErrorType,
                  confidence: test.llmInteractionDataSummary.analysisConfidence,
                },
                testInfo: {
                  testId: test.testId,
                  testNumber: test.testNumber,
                  testName: test.testName,
                  suiteId: test.suiteId,
                  score: test.score,
                  success: test.success,
                  duration: test.duration,
                  status: test.status,
                },
              };
            } else {
              // Fallback: construct interaction data from available test fields
              interaction = this.reconstructLLMInteractionFromTest(test);
            }

            if (interaction && (!options.failedOnly || this.isFailedLLMInteraction(interaction))) {
              interactions.push(interaction);
            }
          });
        }
      });
    }

    return interactions;
  }

  isFailedLLMInteraction(interaction) {
    return (
      interaction.analysis?.isError === true ||
      interaction.testInfo?.success === false ||
      interaction.testInfo?.status === 'failed'
    );
  }

  /**
   * Reconstruct LLM interaction data from test result fields
   * Used when dedicated llmInteractionData is not available
   */
  reconstructLLMInteractionFromTest(test) {
    // Skip if no meaningful data is available
    if (!test.llmResponse && !test.actualResult && !test.errors?.length && !test.metrics) {
      return null;
    }

    const interaction = {
      // Reconstruct request information
      request: {
        prompt: test.details?.instruction || `Test: ${test.testName}`,
        timestamp: new Date(test.startTime || Date.now()).toISOString(),
        requestId: `reconstructed_${test.testId}_${Date.now()}`,
        testContext: {
          expectedResult: test.expectedResult,
          maxScore: test.maxScore,
          testType: test.type || 'unknown',
        },
      },

      // Reconstruct response information
      response: {
        content: test.llmResponse || null,
        responseTime: test.metrics?.responseTime || test.duration || 0,
        timestamp: new Date(test.endTime || Date.now()).toISOString(),
        responseId: `reconstructed_resp_${test.testId}_${Date.now()}`,

        // Extract function calls if available
        toolCalls: this.extractToolCallsFromResult(test.actualResult),

        // Response metadata
        tokenCount: test.metrics?.tokenCount || 0,
        responseLength: test.metrics?.responseLength || 0,
        functionCallsCount: test.metrics?.functionCallsCount || 0,
      },

      // Reconstruct analysis information
      analysis: {
        correctToolUsed: test.success && test.actualResult?.tool_name,
        parametersCorrect: test.success,
        taskCompleted: test.success,
        isError: test.status === 'error' || test.errors?.length > 0,
        errorDetails: test.errors?.join('; ') || null,
        confidence: test.metrics?.confidence || null,
        score: test.score || 0,
        maxScore: test.maxScore || 100,
        successRate: test.success ? 100 : 0,
      },

      // Reconstruct detailed logs
      detailedLogs: {
        totalLogs: (test.errors?.length || 0) + (test.warnings?.length || 0) + 1,
        consoleLogs: [
          `Test ${test.testId} (${test.testName}) executed`,
          ...(test.errors || []).map(error => `ERROR: ${error}`),
          ...(test.warnings || []).map(warning => `WARNING: ${warning}`),
          `Result: ${test.status} (score: ${test.score}/${test.maxScore})`,
        ],
        errorLogs: test.errors || [],
        warningLogs: test.warnings || [],
        performanceLogs: test.metrics
          ? [
              `Response time: ${test.metrics.responseTime || test.duration}ms`,
              `Token count: ${test.metrics.tokenCount || 'unknown'}`,
              `Function calls: ${test.metrics.functionCallsCount || 0}`,
            ]
          : [],
      },

      // Test context information
      testInfo: {
        testId: test.testId,
        testNumber: test.testNumber,
        testName: test.testName,
        suiteId: test.suiteId,
        score: test.score,
        success: test.success,
        duration: test.duration,
        status: test.status,

        // Additional context
        startTime: test.startTime,
        endTime: test.endTime,
        expectedResult: test.expectedResult,
        actualResult: test.actualResult,
      },
    };

    return interaction;
  }

  /**
   * Extract tool calls from actualResult
   */
  extractToolCallsFromResult(actualResult) {
    if (!actualResult) return [];

    const toolCalls = [];

    // Handle direct tool call format
    if (actualResult.tool_name) {
      toolCalls.push({
        tool: actualResult.tool_name,
        parameters: actualResult.parameters || {},
        result: actualResult.result || 'executed',
      });
    }

    // Handle array of function calls
    if (Array.isArray(actualResult)) {
      actualResult.forEach(call => {
        if (call.tool_name) {
          toolCalls.push({
            tool: call.tool_name,
            parameters: call.parameters || {},
            result: call.result || 'executed',
          });
        }
      });
    }

    // Handle functionCalls array
    if (actualResult.functionCalls && Array.isArray(actualResult.functionCalls)) {
      actualResult.functionCalls.forEach(call => {
        if (call.tool_name || call.name) {
          toolCalls.push({
            tool: call.tool_name || call.name,
            parameters: call.parameters || call.args || {},
            result: call.result || 'executed',
          });
        }
      });
    }

    return toolCalls;
  }

  /**
   * Calculate average response time from interactions
   */
  calculateAverageResponseTime(interactions) {
    const responseTimes = interactions.map(i => i.response?.responseTime).filter(time => time && time > 0);

    if (responseTimes.length === 0) return 0;

    return responseTimes.reduce((sum, time) => sum + time, 0) / responseTimes.length;
  }

  /**
   * Export detailed HTML report with LLM interactions
   */
  exportDetailedHTMLReport(exportData) {
    try {
      const htmlContent = this.generateDetailedHTMLReport(exportData);

      const blob = new Blob([htmlContent], { type: 'text/html' });
      const url = URL.createObjectURL(blob);

      const a = document.createElement('a');
      a.href = url;
      a.download = 'llm-interactions-report-' + new Date().toISOString().slice(0, 19).replace(/:/g, '-') + '.html';
      a.click();
      URL.revokeObjectURL(url);

      console.log('📤 Detailed HTML report exported');
    } catch (error) {
      console.error('Failed to export HTML report:', error);
    }
  }

  /**
   * Generate detailed HTML report with complete LLM interaction data
   */
  generateDetailedHTMLReport(exportData) {
    return `
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Detailed LLM Interaction Report</title>
    <style>
        body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; margin: 0; padding: 20px; background: #f5f5f5; }
        .container { max-width: 1200px; margin: 0 auto; background: white; padding: 30px; border-radius: 8px; box-shadow: 0 2px 10px rgba(0,0,0,0.1); }
        h1 { color: #2c3e50; text-align: center; border-bottom: 3px solid #3498db; padding-bottom: 15px; }
        h2 { color: #34495e; border-bottom: 1px solid #bdc3c7; padding-bottom: 8px; }
        .summary { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 20px; margin: 20px 0; }
        .summary-card { background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: white; padding: 20px; border-radius: 8px; text-align: center; }
        .summary-card h3 { margin: 0 0 10px 0; font-size: 14px; }
        .summary-card .value { font-size: 24px; font-weight: bold; }
        .interaction { border: 1px solid #ddd; border-radius: 8px; margin: 20px 0; overflow: hidden; }
        .interaction-header { background: #34495e; color: white; padding: 15px; }
        .interaction-content { padding: 20px; }
        .section { margin-bottom: 20px; padding: 15px; border-radius: 6px; }
        .request-section { background: #e3f2fd; border-left: 4px solid #2196f3; }
        .response-section { background: #e8f5e8; border-left: 4px solid #4caf50; }
        .thinking-section { background: #f3e5f5; border-left: 4px solid #9c27b0; }
        .debug-section { background: #fff3e0; border-left: 4px solid #ff9800; }
        .error-section { background: #ffebee; border-left: 4px solid #f44336; }
        pre { background: #f8f9fa; padding: 12px; border-radius: 4px; overflow-x: auto; font-size: 12px; border: 1px solid #dee2e6; }
        .metric { display: inline-block; margin: 5px 10px; padding: 5px 10px; background: #ecf0f1; border-radius: 4px; font-size: 12px; }
        details { margin: 10px 0; }
        summary { cursor: pointer; font-weight: bold; padding: 8px; background: #f8f9fa; border-radius: 4px; }
        .log-entry { background: #2c3e50; color: #ecf0f1; padding: 8px; margin: 4px 0; border-radius: 4px; font-family: monospace; font-size: 11px; }
    </style>
</head>
<body>
    <div class="container">
        <h1>🤖 Detailed LLM Interaction Report</h1>
        <p><strong>Generated:</strong> ${exportData.metadata.exportTimestamp}</p>
        <p><strong>Benchmark Date:</strong> ${new Date(exportData.metadata.benchmarkTimestamp).toLocaleString()}</p>
        
        <div class="summary">
            <div class="summary-card">
                <h3>Total Interactions</h3>
                <div class="value">${exportData.summary.totalInteractions}</div>
            </div>
            <div class="summary-card">
                <h3>Successful</h3>
                <div class="value">${exportData.summary.successfulInteractions}</div>
            </div>
            <div class="summary-card">
                <h3>Failed</h3>
                <div class="value">${exportData.summary.failedInteractions}</div>
            </div>
            <div class="summary-card">
                <h3>Avg Response Time</h3>
                <div class="value">${Math.round(exportData.summary.averageResponseTime)}ms</div>
            </div>
            <div class="summary-card">
                <h3>Console Logs</h3>
                <div class="value">${exportData.summary.totalConsoleLogs}</div>
            </div>
        </div>
        
        <h2>📋 Detailed Interactions</h2>
        
        ${exportData.interactions
          .map(
            interaction => `
            <div class="interaction">
                <div class="interaction-header">
                    <h3 style="margin: 0;">🧪 ${this.escapeHtml(
                      this.formatTestLabel(
                        interaction.testInfo?.testNumber ?? interaction.testNumber,
                        interaction.testInfo?.testName || interaction.testName
                      )
                    )}</h3>
                    <div style="font-size: 12px; opacity: 0.9;">
                        Test ID: ${this.escapeHtml(interaction.testInfo?.testId || interaction.testId)} |
                        Request ID: ${this.escapeHtml(interaction.request?.requestId || 'N/A')} | 
                        Score: ${this.escapeHtml(interaction.testInfo?.score ?? 'N/A')}/${this.escapeHtml(interaction.testInfo?.maxScore || 100)}
                    </div>
                </div>
                
                <div class="interaction-content">
                    <!-- Request Section -->
                    <div class="section request-section">
                        <h4>📤 Request Information</h4>
                        <div class="metric">Provider: ${this.escapeHtml(interaction.request?.provider || 'N/A')}</div>
                        <div class="metric">Model: ${this.escapeHtml(interaction.request?.model || 'N/A')}</div>
                        <div class="metric">Temperature: ${this.escapeHtml(interaction.request?.temperature ?? 'N/A')}</div>
                        <div class="metric">Max Tokens: ${this.escapeHtml(interaction.request?.maxTokens ?? 'N/A')}</div>
                        <div class="metric">Timeout: ${interaction.request?.timeout ? interaction.request.timeout / 1000 + 's' : 'N/A'}</div>
                        
                        <details>
                            <summary>👤 User Prompt</summary>
                            <pre>${this.escapeHtml(interaction.request?.instruction || 'Not available')}</pre>
                        </details>
                        <details>
                            <summary>📝 Full Prompt</summary>
                            <pre>${this.escapeHtml(`System Prompt:\n${interaction.request?.systemPrompt || 'Not available'}\n\nUser Instruction:\n${interaction.request?.instruction || 'Not available'}`)}</pre>
                        </details>
                    </div>
                    
                    <!-- Response Section -->
                    <div class="section response-section">
                        <h4>📥 Response Information</h4>
                        <div class="metric">Response Time: ${interaction.response?.responseTime || 0}ms</div>
                        <div class="metric">Length: ${interaction.response?.rawResponse?.length || 0} chars</div>
                        <div class="metric">Function Calls: ${interaction.response?.functionCalls?.length || 0}</div>
                        <div class="metric">Tokens: ${interaction.response?.tokenUsage?.totalTokens || 0}</div>
                        
                        <details>
                            <summary>🗨️ Raw Response</summary>
                            <pre>${this.escapeHtml(interaction.response?.rawResponse || 'Not available')}</pre>
                        </details>
                    </div>
                    
                    <!-- Thinking Process -->
                    ${
                      interaction.detailedLogs?.thinkingProcess?.thinkingContent
                        ? `
                    <div class="section thinking-section">
                        <h4>🧠 LLM Thinking Process</h4>
                        <pre>${this.escapeHtml(interaction.detailedLogs.thinkingProcess.thinkingContent)}</pre>
                    </div>
                    `
                        : ''
                    }
                    
                    <!-- Debug Information -->
                    ${
                      interaction.detailedLogs?.llmRawResponse?.sectionFound
                        ? `
                    <div class="section debug-section">
                        <h4>🔍 Debug Information</h4>
                        <div class="metric">Response Type: ${this.escapeHtml(interaction.detailedLogs.llmRawResponse.responseType || 'N/A')}</div>
                        <div class="metric">Original Length: ${this.escapeHtml(interaction.detailedLogs.llmRawResponse.responseLength ?? 'N/A')}</div>
                        <div class="metric">Trimmed Length: ${this.escapeHtml(interaction.detailedLogs.llmRawResponse.trimmedLength ?? 'N/A')}</div>
                        
                        ${
                          interaction.detailedLogs.llmRawResponse.hexDump
                            ? `
                        <details>
                            <summary>🔢 Hex Dump</summary>
                            <pre>${this.escapeHtml(interaction.detailedLogs.llmRawResponse.hexDump)}</pre>
                        </details>
                        `
                            : ''
                        }
                    </div>
                    `
                        : ''
                    }
                    
                    <!-- Error Information -->
                    ${
                      interaction.analysis?.isError
                        ? `
                    <div class="section error-section">
                        <h4>❌ Error Information</h4>
                        <div class="metric">Error Type: ${this.escapeHtml(interaction.analysis.errorType || 'Unknown')}</div>
                        <div class="metric">Error Message: ${this.escapeHtml(interaction.analysis.errorMessage || 'No details')}</div>
                    </div>
                    `
                        : ''
                    }
                    
                    <!-- Complete Console Logs -->
                    ${
                      interaction.detailedLogs?.logs
                        ? `
                    <details>
                        <summary>📜 Complete Console Logs (${interaction.detailedLogs.totalLogs} entries)</summary>
                        <div style="max-height: 400px; overflow-y: auto;">
                            ${interaction.detailedLogs.logs
                              .map(
                                log => `
                                <div class="log-entry">
                                    <div style="font-size: 10px; color: #bdc3c7;">[${this.escapeHtml(log.timestamp)}]</div>
                                    <pre style="margin: 2px 0; color: #ecf0f1;">${this.escapeHtml(log.message)}</pre>
                                </div>
                            `
                              )
                              .join('')}
                        </div>
                    </details>
                    `
                        : ''
                    }
                </div>
            </div>
        `
          )
          .join('')}
        
        <div style="margin-top: 40px; padding: 20px; background: #f8f9fa; border-radius: 8px;">
            <h3>📊 Export Information</h3>
            <p><strong>Export Timestamp:</strong> ${exportData.metadata.exportTimestamp}</p>
            <p><strong>Total Interactions:</strong> ${exportData.summary.totalInteractions}</p>
            <p><strong>Total Console Logs:</strong> ${exportData.summary.totalConsoleLogs}</p>
            <p><strong>Average Response Time:</strong> ${Math.round(exportData.summary.averageResponseTime)}ms</p>
        </div>
    </div>
</body>
</html>
        `;
  }

  /**
   * Generate detailed LLM interaction display for test results
   * Supports: full llmInteractionData, on-disk persisted data, or summary-only display
   */
  generateLLMInteractionDisplay(testResult) {
    // Case 1: Full interaction data available in memory (pre-slim or restored)
    if (testResult.llmInteractionData) {
      return this._renderFullInteractionDisplay(testResult.llmInteractionData);
    }

    // Case 2: Summary available (slim result) — show summary + disk load button
    if (testResult.llmInteractionDataSummary) {
      return this._renderSummaryInteractionDisplay(testResult);
    }

    // Case 3: Try fallback reconstruction from test result fields
    const reconstructed = this.reconstructLLMInteractionFromTest(testResult);
    if (reconstructed) {
      return this._renderFullInteractionDisplay(reconstructed);
    }

    return '<div class="llm-interaction-missing">❌ No LLM interaction data available</div>';
  }

  /**
   * Render full LLM interaction display from complete interaction data object
   */
  _renderFullInteractionDisplay(interaction) {
    const requestData = interaction.request || {};
    const responseData = interaction.response || {};
    const analysisData = interaction.analysis || {};

    return `
            <div class="llm-interaction-details" style="border: 1px solid #ddd; border-radius: 8px; margin: 10px 0; background: #f9f9f9;">
                <div class="interaction-header" style="background: #34495e; color: white; padding: 10px; border-radius: 8px 8px 0 0;">
                    <h4 style="margin: 0; font-size: 14px;">🤖 LLM Interaction Details</h4>
                    <div style="font-size: 11px; opacity: 0.8;">
                        Request ID: ${requestData.requestId || 'N/A'} | 
                        Timestamp: ${interaction.timestamp || 'N/A'}
                    </div>
                </div>
                
                <div class="interaction-content" style="padding: 15px;">
                    <!-- Request Information -->
                    <div class="request-section" style="margin-bottom: 20px;">
                        <h5 style="color: #2c3e50; margin-bottom: 10px; border-bottom: 1px solid #bdc3c7; padding-bottom: 5px;">
                            📤 Request Information
                        </h5>
                        <div class="request-details" style="background: var(--bg-primary, white); color: var(--text-primary, #1f2937); padding: 10px; border-radius: 4px; border-left: 4px solid #3498db;">
                            <div style="margin-bottom: 8px;">
                                <strong>Provider:</strong> ${this.escapeHtml(requestData.provider || 'Not specified')} |
                                <strong>Model:</strong> ${this.escapeHtml(requestData.model || 'Not specified')} |
                                <strong>Timeout:</strong> ${requestData.timeout ? requestData.timeout / 1000 + 's' : 'N/A'}
                            </div>
                            <div style="margin-bottom: 8px;">
                                <strong>Temperature:</strong> ${this.escapeHtml(requestData.temperature ?? 'N/A')} |
                                <strong>Max Tokens:</strong> ${this.escapeHtml(requestData.maxTokens ?? 'N/A')} |
                                <strong>Context Length:</strong> ${requestData.contextLength || 0}
                            </div>
                            <div style="margin-bottom: 10px;">
                                <strong>Available Tools:</strong> ${requestData.availableTools ? this.escapeHtml(requestData.availableTools.join(', ')) : 'None'}
                            </div>
                            <details style="margin-top: 10px;">
                                <summary style="cursor: pointer; font-weight: bold; color: #2980b9;">👤 User Prompt (Click to expand)</summary>
                                <pre style="background: var(--bg-secondary, #ecf0f1); color: var(--text-primary, #1f2937); padding: 10px; border-radius: 4px; font-size: 11px; overflow-x: auto; margin-top: 8px; white-space: pre-wrap;">${this.escapeHtml(requestData.instruction || 'Not available')}</pre>
                            </details>
                            <details style="margin-top: 10px;">
                                <summary style="cursor: pointer; font-weight: bold; color: #e67e22;">📝 Full Prompt (Click to expand)</summary>
                                <pre style="background: var(--bg-secondary, #ecf0f1); color: var(--text-primary, #1f2937); padding: 10px; border-radius: 4px; font-size: 11px; overflow-x: auto; margin-top: 8px; white-space: pre-wrap;">${this.escapeHtml(`System Prompt:\n${requestData.systemPrompt || 'Not available'}\n\nUser Instruction:\n${requestData.instruction || 'Not available'}`)}</pre>
                            </details>
                            <details style="margin-top: 10px;">
                                <summary style="cursor: pointer; font-weight: bold; color: #8e44ad;">🔧 System Prompt (Click to expand)</summary>
                                <pre style="background: var(--bg-secondary, #ecf0f1); color: var(--text-primary, #1f2937); padding: 10px; border-radius: 4px; font-size: 11px; overflow-x: auto; margin-top: 8px; white-space: pre-wrap;">${this.escapeHtml(requestData.systemPrompt || 'Not available')}</pre>
                            </details>
                        </div>
                    </div>
                    
                    <!-- Response Information -->
                    <div class="response-section" style="margin-bottom: 20px;">
                        <h5 style="color: var(--text-primary, #2c3e50); margin-bottom: 10px; border-bottom: 1px solid var(--border-color, #bdc3c7); padding-bottom: 5px;">
                            📥 Response Information
                        </h5>
                        <div class="response-details" style="background: var(--bg-primary, white); color: var(--text-primary, #1f2937); padding: 10px; border-radius: 4px; border-left: 4px solid #27ae60;">
                            <div style="margin-bottom: 8px;">
                                <strong>Response Time:</strong> ${responseData.responseTime || 0}ms |
                                <strong>Response Length:</strong> ${responseData.rawResponse ? responseData.rawResponse.length : 0} chars |
                                <strong>Function Calls:</strong> ${responseData.functionCalls ? responseData.functionCalls.length : 0}
                            </div>
                            <div style="margin-bottom: 8px;">
                                <strong>Token Usage:</strong> 
                                Prompt: ${responseData.tokenUsage?.promptTokens || 0}, 
                                Completion: ${responseData.tokenUsage?.completionTokens || 0}, 
                                Total: ${responseData.tokenUsage?.totalTokens || 0}
                            </div>
                            <details style="margin-top: 10px;">
                                <summary style="cursor: pointer; font-weight: bold; color: #27ae60;">🗨️ Raw Response (Click to expand)</summary>
                                <pre style="background: var(--bg-secondary, #ecf0f1); color: var(--text-primary, #1f2937); padding: 10px; border-radius: 4px; font-size: 11px; overflow-x: auto; margin-top: 8px; white-space: pre-wrap;">${this.escapeHtml(responseData.rawResponse || responseData.content || 'Not available')}</pre>
                            </details>
                            ${
                              responseData.processedResponse &&
                              responseData.processedResponse !== responseData.rawResponse
                                ? `
                            <details style="margin-top: 10px;">
                                <summary style="cursor: pointer; font-weight: bold; color: #f39c12;">⚙️ Processed Response (Click to expand)</summary>
                                <pre style="background: var(--bg-secondary, #ecf0f1); color: var(--text-primary, #1f2937); padding: 10px; border-radius: 4px; font-size: 11px; overflow-x: auto; margin-top: 8px; white-space: pre-wrap;">${this.escapeHtml(responseData.processedResponse)}</pre>
                            </details>
                            `
                                : ''
                            }
                            
                            <!-- ENHANCED: Add detailed debug information from Console logs -->
                            ${interaction.detailedLogs ? this.generateDetailedLogsDisplay(interaction.detailedLogs) : ''}
                        </div>
                    </div>
                    
                    <!-- Analysis Information -->
                    <div class="analysis-section">
                        <h5 style="color: #2c3e50; margin-bottom: 10px; border-bottom: 1px solid #bdc3c7; padding-bottom: 5px;">
                            🔍 Quality Analysis
                        </h5>
                        <div class="analysis-details" style="background: white; padding: 10px; border-radius: 4px; border-left: 4px solid ${analysisData.isError ? '#e74c3c' : '#9b59b6'};">
                            <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; margin-bottom: 10px;">
                                <div style="text-align: center; padding: 8px; background: #ecf0f1; border-radius: 4px;">
                                    <div style="font-size: 16px; font-weight: bold; color: ${BenchmarkUI.getConfidenceColor(analysisData.confidence)};">
                                        ${analysisData.confidence !== null && analysisData.confidence !== undefined ? analysisData.confidence.toFixed(1) : 'N/A'}
                                    </div>
                                    <div style="font-size: 11px; color: #7f8c8d;">Confidence</div>
                                </div>
                                <div style="text-align: center; padding: 8px; background: #ecf0f1; border-radius: 4px;">
                                    <div style="font-size: 16px; font-weight: bold; color: ${BenchmarkUI.getComplexityColor(analysisData.complexity)};">
                                        ${analysisData.complexity !== null && analysisData.complexity !== undefined ? analysisData.complexity.toFixed(1) : 'N/A'}
                                    </div>
                                    <div style="font-size: 11px; color: #7f8c8d;">Complexity</div>
                                </div>
                                <div style="text-align: center; padding: 8px; background: #ecf0f1; border-radius: 4px;">
                                    <div style="font-size: 16px; font-weight: bold; color: ${BenchmarkUI.getAmbiguityColor(analysisData.ambiguity)};">
                                        ${analysisData.ambiguity !== null && analysisData.ambiguity !== undefined ? analysisData.ambiguity.toFixed(1) : 'N/A'}
                                    </div>
                                    <div style="font-size: 11px; color: #7f8c8d;">Ambiguity</div>
                                </div>
                                <div style="text-align: center; padding: 8px; background: #ecf0f1; border-radius: 4px;">
                                    <div style="font-size: 16px; font-weight: bold; color: ${BenchmarkUI.getRelevanceColor(analysisData.contextRelevance)};">
                                        ${analysisData.contextRelevance !== null && analysisData.contextRelevance !== undefined ? analysisData.contextRelevance.toFixed(1) : 'N/A'}
                                    </div>
                                    <div style="font-size: 11px; color: #7f8c8d;">Relevance</div>
                                </div>
                            </div>
                            ${
                              analysisData.isError
                                ? `
                            <div style="background: #f8d7da; border: 1px solid #f5c6cb; border-radius: 4px; padding: 8px; margin-top: 8px;">
                                <strong style="color: #721c24;">❌ Error Detected:</strong> 
                                <span style="color: #721c24;">${analysisData.errorType || 'Unknown'} - ${analysisData.errorMessage || 'No details'}</span>
                            </div>
                            `
                                : ''
                            }
                        </div>
                    </div>
                </div>
            </div>
        `;
  }

  /**
   * Render summary LLM interaction display from llmInteractionDataSummary.
   * Shows key metrics at a glance with a button to load full details from disk.
   */
  /**
   * A timed-out test has no response time: say how long it ran instead of
   * showing 0 ms beside the calls it did make.
   */
  formatSummaryResponseTime(summary) {
    if (Number.isFinite(summary?.responseTime) && summary.responseTime > 0) return `${summary.responseTime}ms`;
    if (summary?.analysisErrorType === 'timeout') {
      return Number.isFinite(summary.totalExecutionTime) && summary.totalExecutionTime > 0
        ? `timed out after ${summary.totalExecutionTime}ms`
        : 'timed out';
    }
    return 'N/A';
  }

  _renderSummaryInteractionDisplay(testResult) {
    const s = testResult.llmInteractionDataSummary;
    const responseTimeLabel = this.formatSummaryResponseTime(s);
    const diskPath = s.diskPath;
    const hasDiskData = !!diskPath;
    const uniqueId = `llm-detail-${testResult.testId || Date.now()}`;

    return `
            <div class="llm-interaction-details" id="${uniqueId}" style="border: 1px solid #ddd; border-radius: 8px; margin: 10px 0; background: #f9f9f9;">
                <div class="interaction-header" style="background: #34495e; color: white; padding: 10px; border-radius: 8px 8px 0 0;">
                    <h4 style="margin: 0; font-size: 14px;">🤖 LLM Interaction Summary</h4>
                    <div style="font-size: 11px; opacity: 0.8;">
                        Provider: ${s.requestProvider || 'N/A'} | Model: ${s.requestModel || 'N/A'} | Response: ${responseTimeLabel}
                    </div>
                </div>

                <div class="interaction-content" style="padding: 15px;">
                    <!-- Quick Stats Grid -->
                    <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 10px; margin-bottom: 15px;">
                        <div style="text-align: center; padding: 8px; background: white; border-radius: 4px; border-left: 3px solid #3498db;">
                            <div style="font-size: 14px; font-weight: bold;">${s.requestProvider || 'N/A'}</div>
                            <div style="font-size: 11px; color: #7f8c8d;">Provider</div>
                        </div>
                        <div style="text-align: center; padding: 8px; background: white; border-radius: 4px; border-left: 3px solid #2ecc71;">
                            <div style="font-size: 14px; font-weight: bold;">${s.requestModel || 'N/A'}</div>
                            <div style="font-size: 11px; color: #7f8c8d;">Model</div>
                        </div>
                        <div style="text-align: center; padding: 8px; background: white; border-radius: 4px; border-left: 3px solid #e67e22;">
                            <div style="font-size: 14px; font-weight: bold;">${responseTimeLabel}</div>
                            <div style="font-size: 11px; color: #7f8c8d;">Response Time</div>
                        </div>
                        <div style="text-align: center; padding: 8px; background: white; border-radius: 4px; border-left: 3px solid #9b59b6;">
                            <div style="font-size: 14px; font-weight: bold;">${s.functionCallCount || 0}</div>
                            <div style="font-size: 11px; color: #7f8c8d;">Function Calls</div>
                        </div>
                        <div style="text-align: center; padding: 8px; background: white; border-radius: 4px; border-left: 3px solid #1abc9c;">
                            <div style="font-size: 14px; font-weight: bold;">${s.executionRounds || 0}</div>
                            <div style="font-size: 11px; color: #7f8c8d;">Execution Rounds</div>
                        </div>
                        <div style="text-align: center; padding: 8px; background: white; border-radius: 4px; border-left: 3px solid ${s.analysisIsError ? '#e74c3c' : '#27ae60'};">
                            <div style="font-size: 14px; font-weight: bold;">${s.analysisIsError ? '❌ Error' : '✅ OK'}</div>
                            <div style="font-size: 11px; color: #7f8c8d;">Status</div>
                        </div>
                    </div>

                    <!-- Token Usage -->
                    ${
                      s.tokenUsage
                        ? `
                    <div style="background: white; padding: 8px; border-radius: 4px; margin-bottom: 10px; font-size: 12px;">
                        <strong>Token Usage:</strong> Prompt: ${s.tokenUsage.promptTokens || 0}, Completion: ${s.tokenUsage.completionTokens || 0}, Total: ${s.tokenUsage.totalTokens || 0}
                    </div>`
                        : ''
                    }

                    <!-- Tool Call Rounds -->
                    ${
                      s.toolCallRounds && s.toolCallRounds.length > 0
                        ? `
                    <details style="margin-top: 10px;">
                        <summary style="cursor: pointer; font-weight: bold; color: #2980b9;">🔄 Tool Call Rounds (${s.toolCallRounds.length})</summary>
                        <pre style="background: var(--bg-primary, white); color: var(--text-primary, #1f2937); padding: 10px; border-radius: 4px; font-size: 11px; overflow-x: auto; margin-top: 8px; white-space: pre-wrap;">${this.escapeHtml(JSON.stringify(s.toolCallRounds, null, 2))}</pre>
                    </details>`
                        : ''
                    }

                    <!-- Confidence -->
                    ${
                      s.analysisConfidence != null
                        ? `
                    <div style="background: var(--bg-primary, white); color: var(--text-primary, #1f2937); padding: 8px; border-radius: 4px; margin-top: 10px; font-size: 12px;">
                        <strong>Confidence:</strong> <span style="color: ${BenchmarkUI.getConfidenceColor(s.analysisConfidence)}; font-weight: bold;">${s.analysisConfidence.toFixed(1)}</span>
                    </div>`
                        : ''
                    }

                    <!-- Load Full Details from Disk -->
                    ${
                      hasDiskData
                        ? `
                    <div style="margin-top: 15px; padding-top: 15px; border-top: 1px solid var(--border-color, #ddd);">
                        <button type="button" data-disk-path="${this.escapeHtml(diskPath).replace(/"/g, '&quot;')}" data-element-id="${this.escapeHtml(uniqueId).replace(/"/g, '&quot;')}" onclick="window.__benchmarkLoadDiskDataFromButton(this)" style="background: #3498db; color: white; border: none; padding: 8px 16px; border-radius: 4px; cursor: pointer; font-size: 12px;">
                            📂 Load Full Details from Disk
                        </button>
                        <span style="font-size: 10px; color: var(--text-secondary, #95a5a6); margin-left: 8px;">Data persisted to: ${this.escapeHtml(diskPath)}</span>
                    </div>`
                        : `
                    <div style="margin-top: 15px; padding-top: 15px; border-top: 1px solid var(--border-color, #ddd); font-size: 11px; color: var(--text-secondary, #95a5a6);">
                        ℹ️ Full interaction data was not persisted to disk (write failed or unavailable)
                    </div>`
                    }
                </div>
            </div>
        `;
  }

  /**
   * Generate detailed logs display from captured Console output
   */
  generateDetailedLogsDisplay(detailedLogs) {
    if (!detailedLogs) {
      return '';
    }

    return `
            <div style="margin-top: 15px; border-top: 1px solid #ddd; padding-top: 15px;">
                <h6 style="color: #2c3e50; margin-bottom: 10px;">🔍 Detailed Console Logs (${detailedLogs.totalLogs} entries)</h6>
                
                <!-- Thinking Process -->
                ${
                  detailedLogs.thinkingProcess?.thinkingContent
                    ? `
                <details style="margin-bottom: 10px;">
                    <summary style="cursor: pointer; font-weight: bold; color: #9b59b6;">🧠 LLM Thinking Process (Click to expand)</summary>
                    <div style="background: #f8f9fa; border: 1px solid #dee2e6; border-radius: 4px; padding: 12px; margin-top: 8px;">
                        <pre style="background: #fff; padding: 10px; border-radius: 4px; font-size: 11px; white-space: pre-wrap; border: 1px solid #e9ecef;">${this.escapeHtml(detailedLogs.thinkingProcess.thinkingContent)}</pre>
                    </div>
                </details>
                `
                    : ''
                }
                
                <!-- Raw Response Debug Info -->
                ${
                  detailedLogs.llmRawResponse?.sectionFound
                    ? `
                <details style="margin-bottom: 10px;">
                    <summary style="cursor: pointer; font-weight: bold; color: #17a2b8;">📊 Raw Response Debug Info (Click to expand)</summary>
                    <div style="background: #f8f9fa; border: 1px solid #dee2e6; border-radius: 4px; padding: 12px; margin-top: 8px;">
                        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 10px; margin-bottom: 10px;">
                            <div><strong>Type:</strong> ${detailedLogs.llmRawResponse.responseType || 'N/A'}</div>
                            <div><strong>Length:</strong> ${detailedLogs.llmRawResponse.responseLength || 'N/A'}</div>
                            <div><strong>Empty:</strong> ${detailedLogs.llmRawResponse.isEmpty || 'N/A'}</div>
                            <div><strong>Undefined:</strong> ${detailedLogs.llmRawResponse.isUndefined || 'N/A'}</div>
                        </div>
                        ${
                          detailedLogs.llmRawResponse.firstChars
                            ? `
                        <div style="margin-bottom: 8px;">
                            <strong>First 100 chars:</strong>
                            <pre style="background: #fff; padding: 8px; border-radius: 4px; font-size: 10px; border: 1px solid #e9ecef;">${this.escapeHtml(detailedLogs.llmRawResponse.firstChars)}</pre>
                        </div>
                        `
                            : ''
                        }
                        ${
                          detailedLogs.llmRawResponse.hexDump
                            ? `
                        <div style="margin-bottom: 8px;">
                            <strong>Hex Dump (first 50 chars):</strong>
                            <pre style="background: #fff; padding: 8px; border-radius: 4px; font-size: 10px; font-family: monospace; border: 1px solid #e9ecef;">${this.escapeHtml(detailedLogs.llmRawResponse.hexDump)}</pre>
                        </div>
                        `
                            : ''
                        }
                    </div>
                </details>
                `
                    : ''
                }
                
                <!-- Tool Call History -->
                ${
                  detailedLogs.toolCallHistory?.toolCallRounds.length > 0
                    ? `
                <details style="margin-bottom: 10px;">
                    <summary style="cursor: pointer; font-weight: bold; color: #28a745;">🔧 Function Call Rounds (Click to expand)</summary>
                    <div style="background: #f8f9fa; border: 1px solid #dee2e6; border-radius: 4px; padding: 12px; margin-top: 8px;">
                        ${detailedLogs.toolCallHistory.toolCallRounds
                          .map(
                            round => `
                            <div style="background: #fff; padding: 10px; margin: 5px 0; border-radius: 4px; border-left: 3px solid #28a745;">
                                <div style="font-weight: bold; margin-bottom: 6px;">
                                    <strong>Round ${round.current}/${round.total}</strong> - ${round.timestamp}
                                </div>
                                ${
                                  round.tools && round.tools.length > 0
                                    ? `
                                <div style="margin-left: 15px; padding: 6px; background: #e7f5e7; border-radius: 3px;">
                                    <strong style="color: #28a745;">🎯 Tools Called:</strong>
                                    <div style="margin-top: 4px;">
                                        ${round.tools
                                          .map(
                                            tool => `
                                            <span style="display: inline-block; background: #28a745; color: white; padding: 2px 8px; margin: 2px; border-radius: 3px; font-size: 11px;">
                                                ${tool}
                                            </span>
                                        `
                                          )
                                          .join('')}
                                    </div>
                                </div>
                                `
                                    : `
                                <div style="margin-left: 15px; padding: 6px; background: #fff3cd; border-radius: 3px;">
                                    <span style="color: #856404; font-size: 11px;">⚠️ No tools detected in this round</span>
                                </div>
                                `
                                }
                            </div>
                        `
                          )
                          .join('')}
                        
                        ${
                          detailedLogs.toolCallHistory.skippedTools.length > 0
                            ? `
                        <div style="margin-top: 10px;">
                            <strong>Skipped Tools:</strong> ${detailedLogs.toolCallHistory.skippedTools.join(', ')}
                        </div>
                        `
                            : ''
                        }
                    </div>
                </details>
                `
                    : ''
                }
                
                <!-- Conversation History Debug -->
                ${
                  detailedLogs.conversationHistory?.historyEntries.length > 0
                    ? `
                <details style="margin-bottom: 10px;">
                    <summary style="cursor: pointer; font-weight: bold; color: #6f42c1;">💬 Conversation History Debug (Click to expand)</summary>
                    <div style="background: #f8f9fa; border: 1px solid #dee2e6; border-radius: 4px; padding: 12px; margin-top: 8px;">
                        <div style="margin-bottom: 10px;"><strong>Total History Length:</strong> ${detailedLogs.conversationHistory.historyLength || 'N/A'}</div>
                        ${detailedLogs.conversationHistory.historyEntries
                          .map(
                            (entry, index) => `
                            <div style="background: #fff; padding: 8px; margin: 5px 0; border-radius: 4px; border-left: 3px solid ${entry.role === 'user' ? '#007bff' : entry.role === 'assistant' ? '#28a745' : '#6c757d'};">
                                <strong>History[${entry.index}]</strong> - Role: ${entry.role}, Length: ${entry.contentLength} chars
                                ${
                                  detailedLogs.conversationHistory.contentPreviews[index]
                                    ? `
                                <div style="font-size: 10px; color: #6c757d; margin-top: 4px; font-style: italic;">
                                    Preview: ${detailedLogs.conversationHistory.contentPreviews[index]}
                                </div>
                                `
                                    : ''
                                }
                            </div>
                        `
                          )
                          .join('')}
                    </div>
                </details>
                `
                    : ''
                }
                
                <!-- Parse Debug Information -->
                ${
                  detailedLogs.parseDebugInfo?.parseSteps.length > 0
                    ? `
                <details style="margin-bottom: 10px;">
                    <summary style="cursor: pointer; font-weight: bold; color: #dc3545;">🔍 Response Parse Debug (Click to expand)</summary>
                    <div style="background: #f8f9fa; border: 1px solid #dee2e6; border-radius: 4px; padding: 12px; margin-top: 8px;">
                        <!-- SONG'S REQUEST: Show detected tools prominently -->
                        ${
                          detailedLogs.parseDebugInfo.detectedTools?.length > 0
                            ? `
                        <div style="background: #d4edda; border: 1px solid #c3e6cb; border-radius: 4px; padding: 10px; margin-bottom: 12px;">
                            <strong style="color: #155724;">🎯 DETECTED TOOLS (${detailedLogs.parseDebugInfo.detectedTools.length}):</strong>
                            <div style="margin-top: 8px;">
                                ${detailedLogs.parseDebugInfo.detectedTools
                                  .map(
                                    tool => `
                                    <div style="background: #fff; padding: 6px; margin: 3px 0; border-radius: 3px; font-size: 11px; border-left: 3px solid #28a745;">
                                        <strong style="color: #28a745;">📋 ${tool.tool}</strong> 
                                        <span style="color: #6c757d;">(via ${tool.method})</span>
                                        ${tool.parameters ? `<br><span style="font-size: 10px; color: #495057;">Parameters: ${JSON.stringify(tool.parameters)}</span>` : ''}
                                    </div>
                                  `
                                  )
                                  .join('')}
                            </div>
                        </div>
                        `
                            : `
                        <div style="background: #f8d7da; border: 1px solid #f5c6cb; border-radius: 4px; padding: 10px; margin-bottom: 12px;">
                            <strong style="color: #721c24;">⚠️ NO TOOLS DETECTED</strong>
                            <div style="font-size: 11px; color: #721c24; margin-top: 4px;">No valid tool calls were found in the parsing process</div>
                        </div>
                        `
                        }
                        
                        <!-- Parse Steps -->
                        <div style="margin-top: 8px;">
                            <strong style="color: #495057;">Parse Steps:</strong>
                            ${detailedLogs.parseDebugInfo.parseSteps
                              .map(
                                step => `
                                <div style="background: #fff; padding: 6px; margin: 3px 0; border-radius: 3px; font-size: 10px; font-family: monospace;">
                                    ${step}
                                </div>
                            `
                              )
                              .join('')}
                        </div>
                    </div>
                </details>
                `
                    : ''
                }
                
                <!-- Complete Console Log Dump -->
                ${
                  detailedLogs.logs && detailedLogs.logs.length > 0
                    ? `
                <details style="margin-bottom: 10px;">
                    <summary style="cursor: pointer; font-weight: bold; color: #fd7e14;">📜 Complete Console Log Dump (Click to expand)</summary>
                    <div style="background: #2c3e50; color: #ecf0f1; border-radius: 4px; padding: 12px; margin-top: 8px; max-height: 400px; overflow-y: auto;">
                        ${detailedLogs.logs
                          .map(
                            log => `
                            <div style="margin-bottom: 8px; padding: 6px; background: rgba(255,255,255,0.1); border-radius: 3px;">
                                <div style="font-size: 10px; color: #bdc3c7;">[${this.escapeHtml(log.timestamp)}]</div>
                                <pre style="margin: 4px 0; font-size: 11px; white-space: pre-wrap;">${this.escapeHtml(log.message)}</pre>
                            </div>
                        `
                          )
                          .join('')}
                    </div>
                </details>`
                    : `
                <div style="padding: 10px; font-size: 11px; color: #7f8c8d; font-style: italic; background: #f8f9fa; border-radius: 4px; border: 1px dashed #dee2e6; margin-top: 10px;">
                    ℹ️ Complete raw console logs have been discarded for memory optimization. Use the sections above to see extracted details.
                </div>
                `
                }
            </div>
        `;
  }

  /**
   * Get color for confidence score (5-point scale)
   */
  static getConfidenceColor(confidence) {
    if (confidence === null || confidence === undefined) return '#95a5a6';
    if (confidence >= 4.0) return '#27ae60'; // High confidence (4.0-5.0)
    if (confidence >= 3.0) return '#f39c12'; // Medium confidence (3.0-3.9)
    return '#e74c3c'; // Low confidence (0-2.9)
  }

  /**
   * Get color for complexity score (5-point scale)
   */
  static getComplexityColor(complexity) {
    if (complexity === null || complexity === undefined) return '#95a5a6';
    if (complexity >= 7.0) return '#e74c3c'; // High complexity (7.0-10.0)
    if (complexity >= 4.0) return '#f39c12'; // Medium complexity (4.0-6.9)
    return '#27ae60'; // Low complexity (0-3.9)
  }

  /**
   * Get color for ambiguity score (5-point scale)
   */
  static getAmbiguityColor(ambiguity) {
    if (ambiguity === null || ambiguity === undefined) return '#95a5a6';
    if (ambiguity >= 2.5) return '#e74c3c'; // High ambiguity (2.5-5.0)
    if (ambiguity >= 1.25) return '#f39c12'; // Medium ambiguity (1.25-2.4)
    return '#27ae60'; // Low ambiguity (0-1.24)
  }

  /**
   * Get color for relevance score (5-point scale)
   */
  static getRelevanceColor(relevance) {
    if (relevance === null || relevance === undefined) return '#95a5a6';
    if (relevance >= 4.0) return '#27ae60'; // High relevance (4.0-5.0)
    if (relevance >= 3.0) return '#f39c12'; // Medium relevance (3.0-3.9)
    return '#e74c3c'; // Low relevance (0-2.9)
  }

  /**
   * Get benchmark configuration from UI
   */
  getBenchmarkConfiguration() {
    const selectedSuites = [];
    document.querySelectorAll('input[id^="suite-"]:checked').forEach(cb => {
      selectedSuites.push(cb.id.replace('suite-', ''));
    });

    let allSelectedTests = null;
    let testsBySuite = null;
    if (this.selectedTests && Object.keys(this.selectedTests).length > 0) {
      allSelectedTests = [];
      testsBySuite = {};
      selectedSuites.forEach(suiteId => {
        if (Object.prototype.hasOwnProperty.call(this.selectedTests, suiteId)) {
          testsBySuite[suiteId] = [...this.selectedTests[suiteId]];
          allSelectedTests.push(...this.selectedTests[suiteId]);
        } else {
          const suite = this.framework?.testSuites?.get(suiteId);
          if (suite) {
            const ids = suite.getTests().map(t => t.id);
            testsBySuite[suiteId] = ids;
            allSelectedTests.push(...ids);
          }
        }
      });
    }

    const timeoutRaw = parseInt(document.getElementById('testTimeout')?.value ?? '300000', 10);
    const timeoutValue = Number.isFinite(timeoutRaw) ? timeoutRaw : 300000;
    const testDelayRaw = parseInt(document.getElementById('testDelay')?.value || '0', 10);
    const testDelayValue = Number.isFinite(testDelayRaw) && testDelayRaw >= 0 ? testDelayRaw : 0;

    const config = {
      suites: selectedSuites,
      tests: allSelectedTests,
      testsBySuite,
      generateReport: document.getElementById('generateReport')?.checked !== false,
      includeCharts: document.getElementById('includeCharts')?.checked !== false,
      includeRawData: document.getElementById('includeRawData')?.checked || false,
      includeLLMInteractions: document.getElementById('includeLLMInteractions')?.checked !== false, // Default to true
      llmInteractionsFailedOnly: document.getElementById('llmInteractionsFailedOnly')?.checked === true,
      stopOnError: document.getElementById('stopOnError')?.checked === true,
      verboseLogging: document.getElementById('verboseLogging')?.checked === true,
      timeout: timeoutValue === -1 ? null : timeoutValue, // null means use individual test timeouts
      useIndividualTimeouts: timeoutValue === -1, // Flag to indicate individual timeout mode
      testDelay: testDelayValue, // Delay every 10 tests to avoid rate limits
      concurrency: 1, // Shared browser/ChatBox state requires sequential execution
      defaultDirectory: this.getDefaultDirectory(), // Optional working directory
      harnessMode: document.getElementById('benchmarkHarnessMode')?.value || 'production-parity',
      onProgress: (progress, suiteId, suiteResult) => {
        this.updateMainWindowProgress(progress, suiteId, suiteResult);
      },
      onTestProgress: (progress, testId, testResult, suiteId, testNumber) => {
        this.updateMainWindowTestProgress(progress, testId, testResult, suiteId, testNumber);
      },
      onStateChange: stateEvent => {
        if (stateEvent?.state) {
          this.setRunState(stateEvent.state);
        }
        this.syncRunControlButtons();
      },
    };

    console.log('🔧 [BenchmarkUI] Generated benchmark configuration:', {
      suites: config.suites,
      defaultDirectory: config.defaultDirectory,
      timeout: config.timeout,
      useIndividualTimeouts: config.useIndividualTimeouts,
      testDelay: config.testDelay,
      otherOptions: Object.keys(config).filter(
        key =>
          ![
            'suites',
            'defaultDirectory',
            'timeout',
            'useIndividualTimeouts',
            'testDelay',
            'onProgress',
            'onTestProgress',
          ].includes(key)
      ),
    });

    return config;
  }

  /**
   * Update progress in main window with enhanced test-based tracking
   */
  updateMainWindowProgress(progress, suiteId, suiteResult) {
    const progressFill = document.getElementById('progressFill');
    const currentSuite = document.getElementById('currentSuite');

    if (progressFill) {
      const percentage = Math.min(100, Math.max(0, progress * 100));
      progressFill.style.width = percentage + '%';

      // Update percentage display
      const progressPercentage = document.getElementById('progressPercentage');
      if (progressPercentage) {
        progressPercentage.textContent = `${percentage.toFixed(1)}%`;
      }

      console.log(`📊 [UI Progress] Updated progress bar to ${percentage.toFixed(1)}%`);
    }

    // Always update current suite when provided
    if (currentSuite && suiteId) {
      this.setSuiteLabel(currentSuite, suiteId);
      console.log(`🏆 [UI Suite Update] Current suite updated to: ${suiteId}`);
    }

    if (suiteId && this.runStats) this.runStats.currentSuite = suiteId;
    this.updateHeaderStatus();

    // Per-test counting is already handled in updateMainWindowTestProgress via updateIndividualTestCount().
    // Do NOT accumulate suite-level stats here to avoid double-counting.
    if (suiteResult) {
      console.log(
        `✅ [UI Suite Complete] Suite ${suiteId} completed - Stats: ${suiteResult.stats.totalTests} total, ${suiteResult.stats.passedTests} passed, ${suiteResult.stats.failedTests} failed`
      );
    } else {
      // Suite is starting - no stats to update yet
      console.log(`🚀 [UI Suite Start] Suite ${suiteId} is starting...`);
    }

    // Add total test count display if available
    this.updateTotalTestDisplay();
  }

  /**
   * Format a test's stable suite number for display, e.g. "#12".
   * Accepts a test/result object or a bare number, and returns '' when unnumbered.
   */
  formatTestNumber(testOrNumber) {
    const number = typeof testOrNumber === 'number' ? testOrNumber : (testOrNumber?.testNumber ?? testOrNumber?.number);
    return number ? `#${number}` : '';
  }

  /**
   * Prefix a label with the test number, e.g. "#12 Set Working Directory".
   */
  formatTestLabel(testOrNumber, label) {
    const number = this.formatTestNumber(testOrNumber);
    return number ? `${number} ${label}` : String(label);
  }

  /**
   * Update test progress in main window with enhanced real-time tracking
   */
  updateMainWindowTestProgress(progress, testId, testResult, suiteId, testNumber) {
    const currentTest = document.getElementById('currentTest');
    const progressFill = document.getElementById('progressFill');
    const testLabel = this.formatTestLabel(testNumber ?? testResult?.testNumber, testId);

    // Always update current test name when provided
    if (currentTest && testId) {
      currentTest.textContent = testLabel || '-';
      console.log(`🎯 [UI Test Update] Current test updated to: ${testLabel}`);
    }

    // Update progress bar with real-time test progress
    if (progressFill && typeof progress === 'number') {
      const percentage = Math.min(100, Math.max(0, progress * 100));
      progressFill.style.width = percentage + '%';

      // Update percentage display
      const progressPercentage = document.getElementById('progressPercentage');
      if (progressPercentage) {
        progressPercentage.textContent = `${percentage.toFixed(1)}%`;
      }

      console.log(`📊 [UI Test Progress] Real-time progress: ${percentage.toFixed(1)}% (Test: ${testLabel})`);
    }

    if (testId && this.runStats) this.runStats.currentTest = testLabel;

    // Update elapsed time
    const elapsedTime = document.getElementById('elapsedTime');
    if (elapsedTime && this.startTime) {
      elapsedTime.textContent = this.formatElapsed(Date.now() - this.startTime);
    }

    // Update individual test completion count ONLY when test completes (testResult is not null)
    // Note: runSingleTest() returns status 'passed', 'failed', 'error', or 'cancelled' — NOT 'completed'
    if (testResult && testResult.status !== 'running') {
      this.updateIndividualTestCount(testResult);
      console.log(
        `✅ [UI Test Complete] Test ${testLabel} completed with status: ${testResult.status} (${testResult.success ? 'PASS' : 'FAIL'})`
      );
    } else if (testResult === null) {
      // Test is starting - this is when we update the current test name
      console.log(`🚀 [UI Test Start] Test ${testLabel} is starting...`);
    }

    this.updateHeaderStatus();
  }

  /**
   * Update individual test completion counts in real-time
   */
  updateIndividualTestCount(testResult) {
    if (this.runStats) {
      this.runStats.completed += 1;
      if (testResult.success) this.runStats.passed += 1;
      else this.runStats.failed += 1;
      this.runStats.total = this.getRunTestTotal() || this.runStats.total;
    }

    const completedElement = document.getElementById('completedTests');
    const passedElement = document.getElementById('passedTests');
    const failedElement = document.getElementById('failedTests');
    const total = this.getRunTestTotal() || this.runStats?.total || 0;

    if (completedElement) {
      const completed = this.runStats ? this.runStats.completed : parseInt(completedElement.textContent || '0', 10) + 1;
      completedElement.textContent = total > 0 ? `${completed}/${total}` : String(completed);
    }

    if (passedElement) {
      const passed = this.runStats
        ? this.runStats.passed
        : parseInt(passedElement.textContent || '0', 10) + (testResult.success ? 1 : 0);
      passedElement.textContent = String(passed);
    }

    if (failedElement) {
      const failed = this.runStats
        ? this.runStats.failed
        : parseInt(failedElement.textContent || '0', 10) + (testResult.success ? 0 : 1);
      failedElement.textContent = String(failed);
    }
  }

  /**
   * Update total test count display for better progress context
   */
  updateTotalTestDisplay() {
    const totalTests = this.getRunTestTotal() || this.getLoadedTestTotal();
    if (totalTests > 0) {
      if (this.runStats && !this.runStats.total) {
        this.runStats.total = totalTests;
      }
      const completedElement = document.getElementById('completedTests');
      if (completedElement) {
        const currentCompleted = this.runStats
          ? this.runStats.completed
          : parseInt(completedElement.textContent || '0', 10);
        completedElement.textContent = `${currentCompleted}/${totalTests}`;
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Collapsed-header run digest
  //
  // Collapsing the interface hides the progress panel, which is exactly when a
  // long run is left unattended. The header line takes over that job: run state,
  // progress, pass/fail tally, elapsed time, and the test currently in flight.
  // ---------------------------------------------------------------------------

  /** Blank digest, for a run that has not started yet. */
  createEmptyRunStats() {
    return {
      state: 'idle',
      completed: 0,
      passed: 0,
      failed: 0,
      total: 0,
      currentSuite: '',
      currentTest: '',
    };
  }

  /**
   * How many tests the current run covers. The framework computes this from the
   * selected suites once runAllBenchmarks() starts, so it is 0 until then.
   */
  getRunTestTotal() {
    const framework = this.framework || this.benchmarkManager?.framework;
    const total = Number(framework?.totalTestCount);
    return Number.isFinite(total) && total > 0 ? total : 0;
  }

  /** How many tests are loaded across every suite — all the idle header can know. */
  getLoadedTestTotal() {
    const framework = this.framework || this.benchmarkManager?.framework;
    if (typeof framework?.getTotalTestCount !== 'function') return 0;
    const total = Number(framework.getTotalTestCount());
    return Number.isFinite(total) && total > 0 ? total : 0;
  }

  /** Elapsed run time as mm:ss, matching the progress panel's timer. */
  formatElapsed(ms) {
    const elapsed = Math.max(0, Number(ms) || 0);
    const minutes = Math.floor(elapsed / 60000);
    const seconds = Math.floor((elapsed % 60000) / 1000);
    return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
  }

  /** Move the run to a new state and repaint the header. */
  setRunState(state) {
    if (!this.runStats) this.runStats = this.createEmptyRunStats();
    this.runStats.state = state;
    this.updateHeaderStatus();
  }

  setSuiteLabel(element, suiteId) {
    if (Object.hasOwn(BenchmarkUI.SUITE_NAMES, suiteId)) {
      this.setMessage(element, BenchmarkUI.SUITE_NAMES[suiteId]);
    } else {
      this.setMessage(element, '{{value}}', { value: suiteId ?? '-' });
    }
  }

  /** Render the run digest into the collapsed header. */
  updateHeaderStatus() {
    const statusEl = document.getElementById('benchmarkHeaderStatus');
    if (!statusEl) return;

    if (!this.runStats) this.runStats = this.createEmptyRunStats();
    const stats = this.runStats;

    const chips = {
      idle: { label: 'Idle', icon: 'fa-circle' },
      running: { label: 'Running', icon: 'fa-spinner fa-spin' },
      paused: { label: 'Paused', icon: 'fa-pause-circle' },
      completed: { label: 'Completed', icon: 'fa-check-circle' },
      stopped: { label: 'Stopped', icon: 'fa-stop-circle' },
    };
    const state = chips[stats.state] ? stats.state : 'idle';
    const parts = [
      `<span class="status-chip is-${state}" data-i18n-copy><i class="fas ${chips[state].icon}"></i>${chips[state].label}</span>`,
    ];

    const total = this.getRunTestTotal() || stats.total;
    const loaded = state === 'idle' && stats.completed === 0 ? this.getLoadedTestTotal() : 0;

    if (state === 'idle' && stats.completed === 0) {
      // Nothing has run yet, so report what is loaded instead of a 0/0 tally.
      parts.push('<span class="status-loaded"></span>');
    } else {
      const percent = total ? Math.round((stats.completed / total) * 100) : null;
      parts.push(`${stats.completed}${total ? `/${total}` : ''}${percent === null ? '' : ` (${percent}%)`}`);
      parts.push(`<span class="status-pass">✅ ${stats.passed}</span>`);
      parts.push(`<span class="status-fail">❌ ${stats.failed}</span>`);
      if (this.startTime) parts.push(`⏱ ${this.formatElapsed(Date.now() - this.startTime)}`);
      if (state === 'running' && stats.currentTest) {
        // escapeHtml() covers the text node; the title attribute needs the
        // quote escaped as well or a test id could close it early.
        const label = this.escapeHtml(stats.currentTest);
        parts.push(`<span class="status-current" title="${label.replace(/"/g, '&quot;')}">▶ ${label}</span>`);
      }
    }

    statusEl.innerHTML = parts.join('<span class="status-sep">·</span>');
    this.setMessage(statusEl.querySelector('.status-loaded'), loaded ? '{{count}} tests loaded' : 'Not started', {
      count: loaded,
    });
    window.i18nManager?.updateDOM(statusEl);
  }

  /**
   * Reset progress counters for new benchmark run
   */
  resetProgressCounters() {
    const progressFill = document.getElementById('progressFill');
    const currentSuite = document.getElementById('currentSuite');
    const currentTest = document.getElementById('currentTest');
    const completedTests = document.getElementById('completedTests');
    const passedTests = document.getElementById('passedTests');
    const failedTests = document.getElementById('failedTests');
    const elapsedTime = document.getElementById('elapsedTime');
    const currentProvider = document.getElementById('currentProvider');
    const currentModel = document.getElementById('currentModel');

    if (progressFill) progressFill.style.width = '0%';
    this.setSuiteLabel(currentSuite, null);
    if (currentTest) currentTest.textContent = '-';
    if (completedTests) completedTests.textContent = '0';
    if (passedTests) passedTests.textContent = '0';
    if (failedTests) failedTests.textContent = '0';
    if (elapsedTime) elapsedTime.textContent = '00:00'; // Reset elapsed time
    this.setMessage(currentProvider, '-');
    this.setMessage(currentModel, '-');
    const agentModeElement = document.getElementById('currentAgentMode');
    if (agentModeElement) {
      this.setMessage(agentModeElement, '-');
      agentModeElement.style.color = '#6c757d';
    }

    // Reset percentage display
    const progressPercentage = document.getElementById('progressPercentage');
    if (progressPercentage) progressPercentage.textContent = '0%';

    // Reset startTime to current time
    this.startTime = Date.now();

    // Keep the collapsed-header digest in step with the panel it mirrors.
    this.runStats = this.createEmptyRunStats();
    this.updateHeaderStatus();

    console.log(
      '🔄 [UI Reset] Progress counters reset for new benchmark run, startTime set to:',
      new Date(this.startTime).toLocaleTimeString()
    );
  }

  /**
   * Update model information display in the benchmark progress UI
   */
  updateModelInfo() {
    const providerElement = document.getElementById('currentProvider');
    const modelElement = document.getElementById('currentModel');
    const agentModeElement = document.getElementById('currentAgentMode');

    try {
      const chatManager = this.framework?.chatManager;
      const llmConfigManager = chatManager?.llmConfigManager;

      if (!llmConfigManager) {
        this.setMessage(providerElement, 'Not configured');
        this.setMessage(modelElement, '-');
        this.setMessage(agentModeElement, '-');
        return;
      }

      // Resolve the same way the request does (ChatBox selection first, then
      // the default model) so the panel shows the model that will really run.
      const selection = chatManager?.getChatboxModelSelection?.() || null;
      const providerKey = selection?.providerKey || null;
      const modelName = selection?.model || null;

      const providerName = llmConfigManager.providers[providerKey]?.name || providerKey;
      this.setMessage(providerElement, providerName ? '{{value}}' : 'Unknown', { value: providerName });
      this.setMessage(modelElement, modelName ? '{{value}}' : 'Unknown', { value: modelName });

      // Update Multi-Agent status
      if (agentModeElement) {
        const isAgentEnabled = chatManager?.agentSystemEnabled || false;
        this.setMessage(agentModeElement, isAgentEnabled ? 'Enabled' : 'Disabled');
        agentModeElement.style.color = isAgentEnabled ? '#27ae60' : '#6c757d'; // Green for enabled, gray for disabled
      }

      console.log(
        `🤖 [UI Model Info] Provider: ${providerKey}, Model: ${modelName}, Multi-Agent: ${chatManager?.agentSystemEnabled}`
      );
    } catch (error) {
      console.warn('⚠️ [UI Model Info] Failed to get model info:', error.message);
      this.setMessage(providerElement, 'Error');
      this.setMessage(modelElement, 'Error');
      this.setMessage(agentModeElement, 'Error');
    }
  }

  /**
   * Display results in main window with enhanced LLM interaction details
   */
  displayMainWindowResults(results) {
    const resultsSection = document.getElementById('resultsSection');
    const resultsSummary = document.getElementById('resultsSummary');
    const resultsContent = document.getElementById('resultsContent');

    if (resultsSection) resultsSection.style.display = 'block';
    this.setDynamicToolsStatsButtonEnabled(true);

    const stats = results.overallStats;

    // Calculate total delay time across all suites
    let totalDelayTime = 0;
    results.testSuiteResults.forEach(suite => {
      totalDelayTime += suite.delayTime || 0;
    });

    // Calculate actual test execution time (excluding delays)
    const totalDuration = results.duration;
    const actualDuration = totalDuration - totalDelayTime;

    // Display summary cards
    if (resultsSummary) {
      resultsSummary.innerHTML = `
                <div class="summary-card">
                    <h3 data-i18n-copy>Overall Success Rate</h3>
                    <div class="value">${stats.overallSuccessRate.toFixed(1)}</div>
                    <div class="unit">%</div>
                </div>
                <div class="summary-card">
                    <h3 data-i18n-copy>Tests Passed</h3>
                    <div class="value">${stats.passedTests}</div>
                    <div class="unit">/ ${stats.totalTests}</div>
                </div>
                <div class="summary-card">
                    <h3 data-i18n-copy>Average Score</h3>
                    <div class="value">${stats.scoreStats.percentage.mean.toFixed(1)}</div>
                    <div class="unit">%</div>
                </div>
                <div class="summary-card">
                    <h3 data-i18n-copy>Total Elapsed</h3>
                    <div class="value">${Math.round(totalDuration / 1000)}</div>
                    <div class="unit" data-i18n-copy>seconds</div>
                </div>
                <div class="summary-card">
                    <h3 data-i18n-copy>Actual Test Time</h3>
                    <div class="value">${Math.round(actualDuration / 1000)}</div>
                    <div class="unit" data-i18n-copy>seconds</div>
                </div>
                ${
                  totalDelayTime > 0
                    ? `
                <div class="summary-card">
                    <h3 data-i18n-copy>Batch Delays</h3>
                    <div class="value">${Math.round(totalDelayTime / 1000)}</div>
                    <div class="unit" data-i18n-copy>seconds</div>
                </div>
                `
                    : ''
                }
            `;
    }

    // Display detailed results with filter options
    if (resultsContent) {
      const allTests = (results.testSuiteResults || []).flatMap(s => s.testResults || []);
      const passedCount = allTests.filter(t => t.success).length;
      const failedCount = allTests.length - passedCount;

      resultsContent.innerHTML = `
                ${this.renderDynamicToolsAnalysis(results)}
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 15px; flex-wrap: wrap; gap: 10px;">
                    <h3 style="color: var(--text-primary); margin: 0;" data-i18n-copy>📋 Detailed Results</h3>
                    <div style="display: flex; gap: 8px;">
                        <button id="filterAll" type="button" class="results-filter-btn active" data-i18n-copy>All <span>(${allTests.length})</span></button>
                        <button id="filterPassed" type="button" class="results-filter-btn" data-i18n-copy>Passed <span>(${passedCount})</span></button>
                        <button id="filterFailed" type="button" class="results-filter-btn" data-i18n-copy>Failed <span>(${failedCount})</span></button>
                    </div>
                </div>
                <div id="filteredResults">
                    ${this.renderFilteredResults(results, 'all')}
                </div>
            `;

      const applyFilter = (mode, activeId) => {
        const container = document.getElementById('filteredResults');
        if (container) {
          container.innerHTML = this.renderFilteredResults(results, mode);
        }
        ['filterAll', 'filterPassed', 'filterFailed'].forEach(id => {
          document.getElementById(id)?.classList.toggle('active', id === activeId);
        });
      };

      document.getElementById('filterAll')?.addEventListener('click', () => applyFilter('all', 'filterAll'));
      document.getElementById('filterPassed')?.addEventListener('click', () => applyFilter('passed', 'filterPassed'));
      document.getElementById('filterFailed')?.addEventListener('click', () => applyFilter('failed', 'filterFailed'));
    }
    this.syncResultActionButtons();
  }

  renderDynamicToolsAnalysis(results) {
    const analysis = results?.overallStats?.dynamicToolsAnalysis;

    if (!analysis?.available) {
      return `
                <div id="dynamicToolsStatsPanel" style="border: 1px solid var(--border-color); border-radius: 8px; padding: 16px; margin-bottom: 18px; background: var(--bg-secondary);">
                    <h3 style="color: var(--text-primary); margin: 0 0 8px 0;" data-i18n-copy>Dynamic Tools</h3>
                    <div style="font-size: 13px; color: var(--text-secondary);" data-i18n-copy>
                        Dynamic tool statistics will appear here after running a benchmark with captured prompt metadata.
                    </div>
                </div>
            `;
    }

    const selectedToolCount = analysis.selectedToolCount || {};
    const tokenSavings = analysis.tokenSavings || {};
    const percentSavings = analysis.percentSavings || {};
    const topPrompts = analysis.topTokenSavingPrompts || [];

    return `
                <div id="dynamicToolsStatsPanel" style="border: 1px solid var(--border-color); border-radius: 8px; padding: 16px; margin-bottom: 18px; background: var(--bg-primary);">
                    <div style="display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; margin-bottom: 14px;">
                        <h3 style="color: var(--text-primary); margin: 0;" data-i18n-copy>Dynamic Tools</h3>
                        <span style="font-size: 12px; color: var(--text-secondary);">
                            ${analysis.analyzedPrompts || 0}/${analysis.totalPrompts || 0} <span data-i18n-copy>prompts analyzed</span>
                        </span>
                    </div>
                    <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin-bottom: 14px;">
                        <div style="background: var(--bg-secondary); padding: 12px; border-radius: 6px;">
                            <div style="font-size: 12px; color: var(--text-secondary);" data-i18n-copy>Avg Tools / Prompt</div>
                            <div style="font-size: 22px; font-weight: 700; color: var(--text-primary);">${this.formatBenchmarkNumber(selectedToolCount.mean, 1)}</div>
                        </div>
                        <div style="background: var(--bg-secondary); padding: 12px; border-radius: 6px;">
                            <div style="font-size: 12px; color: var(--text-secondary);" data-i18n-copy>Tool Count Range</div>
                            <div style="font-size: 22px; font-weight: 700; color: var(--text-primary);">${this.formatBenchmarkNumber(selectedToolCount.min, 0)}-${this.formatBenchmarkNumber(selectedToolCount.max, 0)}</div>
                        </div>
                        <div style="background: var(--bg-secondary); padding: 12px; border-radius: 6px;">
                            <div style="font-size: 12px; color: var(--text-secondary);" data-i18n-copy>Tokens Saved</div>
                            <div style="font-size: 22px; font-weight: 700; color: var(--text-primary);">${this.formatBenchmarkInteger(analysis.totalEstimatedTokensSaved || tokenSavings.total)}</div>
                        </div>
                        <div style="background: var(--bg-secondary); padding: 12px; border-radius: 6px;">
                            <div style="font-size: 12px; color: var(--text-secondary);" data-i18n-copy>Avg Savings</div>
                            <div style="font-size: 22px; font-weight: 700; color: var(--text-primary);">${this.formatBenchmarkNumber(analysis.averageEstimatedPercentSaved || percentSavings.mean, 1)}%</div>
                        </div>
                    </div>
                    ${
                      topPrompts.length > 0
                        ? `
                    <details style="font-size: 13px; color: var(--text-secondary);">
                        <summary style="cursor: pointer; color: var(--text-primary); font-weight: 600;" data-i18n-copy>Top token-saving prompts</summary>
                        <div style="margin-top: 10px; display: grid; gap: 8px;">
                            ${topPrompts
                              .slice(0, 5)
                              .map(
                                prompt => `
                                <div style="display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: 10px; align-items: center; padding: 8px; background: var(--bg-secondary); border-radius: 4px;">
                                    <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${this.formatTestLabel(prompt, prompt.testName || prompt.testId || 'Unknown prompt')}</span>
                                    <span>${this.formatBenchmarkInteger(prompt.selectedToolCount)} <span data-i18n-copy>tools</span></span>
                                    <span>${this.formatBenchmarkInteger(prompt.estimatedTokensSaved)} <span data-i18n-copy>tokens saved</span></span>
                                </div>
                            `
                              )
                              .join('')}
                        </div>
                    </details>
                    `
                        : ''
                    }
                </div>
            `;
  }

  formatBenchmarkNumber(value, decimals = 1) {
    const numberValue = Number(value);
    return Number.isFinite(numberValue) ? numberValue.toFixed(decimals) : (0).toFixed(decimals);
  }

  formatBenchmarkInteger(value) {
    const numberValue = Number(value);
    return Number.isFinite(numberValue) ? Math.round(numberValue).toLocaleString() : '0';
  }

  setDynamicToolsStatsButtonEnabled(enabled) {
    const button = document.getElementById('viewDynamicToolsStats');
    if (button) {
      button.disabled = !enabled;
      this.setMessage(
        button,
        enabled ? 'View dynamic tool count and token-saving statistics' : 'Available after a benchmark run completes',
        {},
        'title'
      );
    }
  }

  showDynamicToolsStats() {
    if (!this.currentResults) {
      return;
    }

    const resultsSection = document.getElementById('resultsSection');
    const panel = document.getElementById('dynamicToolsStatsPanel');

    if (resultsSection) {
      resultsSection.style.display = 'block';
    }

    if (panel) {
      panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
      panel.style.outline = '2px solid #2c7be5';
      panel.style.outlineOffset = '2px';
      setTimeout(() => {
        panel.style.outline = '';
        panel.style.outlineOffset = '';
      }, 1600);
    }
  }

  /**
   * Render filtered results based on filter type
   */
  renderFilteredResults(results, filter) {
    const includeLLMInteractions = results?.options?.includeLLMInteractions !== false;
    const failedOnlyInteractions = results?.options?.llmInteractionsFailedOnly === true;

    const renderedSuites = (results?.testSuiteResults || [])
      .map(suite => {
        const suiteTests = suite.testResults || [];
        // Filter tests based on filter type
        const filteredTests = suiteTests.filter(test => {
          if (filter === 'all') return true;
          if (filter === 'passed') return test.success;
          if (filter === 'failed') return !test.success;
          return true;
        });

        // Skip suite if no tests match the filter
        if (filteredTests.length === 0) return '';

        const totalTests = suite.stats?.totalTests || suiteTests.length || 0;
        const passedTests = suite.stats?.passedTests || 0;
        const passRate = totalTests > 0 ? ((passedTests / totalTests) * 100).toFixed(1) : '0.0';
        const actualSec = Math.max(0, Math.round(((suite.duration || 0) - (suite.delayTime || 0)) / 1000));
        const suiteName = String(suite.suiteName || suite.suiteId || '');
        const baseName = Object.hasOwn(BenchmarkUI.SUITE_NAMES, suite.suiteId)
          ? BenchmarkUI.SUITE_NAMES[suite.suiteId]
          : '';
        const suiteLabel =
          baseName && (suiteName === baseName || suiteName.startsWith(`${baseName} (`))
            ? `<span data-i18n-copy>${baseName}</span>${this.escapeHtml(suiteName.slice(baseName.length))}`
            : this.escapeHtml(suiteName);

        return `
                    <div style="border: 1px solid var(--border-color); border-radius: 8px; margin: 15px 0; overflow: hidden;">
                        <div style="background: var(--bg-secondary); padding: 16px 20px; font-weight: bold; cursor: pointer; color: var(--text-primary);" onclick="this.nextElementSibling.style.display = this.nextElementSibling.style.display === 'none' ? 'block' : 'none'">
                            <div style="display: flex; justify-content: space-between; align-items: center; gap: 12px;">
                                <span>${suiteLabel} (${filteredTests.length})</span>
                                <span style="font-size: 14px; color: var(--text-secondary);">
                                    ${passRate}% <span data-i18n-copy>pass rate</span> |
                                    ${actualSec}s <span data-i18n-copy>actual</span>
                                    ${suite.delayTime > 0 ? ` (+${Math.round(suite.delayTime / 1000)}s <span data-i18n-copy>delays</span>)` : ''}
                                </span>
                            </div>
                        </div>
                        <div style="padding: 16px 20px; display: none;">
                            ${filteredTests
                              .map(test => {
                                const cardClass = test.success
                                  ? 'is-passed'
                                  : test.status === 'skipped' || test.status === 'cancelled'
                                    ? 'is-skipped'
                                    : 'is-failed';
                                const showInteraction =
                                  includeLLMInteractions && (!failedOnlyInteractions || !test.success);
                                const errorsList = Array.isArray(test.errors) ? test.errors : [];
                                return `
                                <div class="result-test-card ${cardClass}">
                                    <div style="font-weight: bold; margin-bottom: 5px;">${this.escapeHtml(this.formatTestLabel(test, test.testName))}</div>
                                    <div style="font-size: 13px; color: var(--text-secondary);">
                                        ${this.escapeHtml(test.testId)} |
                                        <span data-i18n-copy>Score:</span> ${test.score}/${test.maxScore} |
                                        <span data-i18n-copy>Duration:</span> ${test.duration}ms |
                                        <span data-i18n-copy>Status:</span> <span data-i18n-copy>${this.escapeHtml(test.status)}</span>
                                    </div>
                                    ${errorsList.length > 0 ? `<div style="font-size: 12px; color: #dc3545; margin-top: 5px;"><span data-i18n-copy>Errors:</span> ${this.escapeHtml(errorsList.join(', '))}</div>` : ''}
                                    
                                    ${showInteraction ? this.generateLLMInteractionDisplay(test) : ''}
                                </div>
                            `;
                              })
                              .join('')}
                        </div>
                    </div>
                `;
      })
      .filter(Boolean)
      .join('');

    if (!renderedSuites) {
      return '<div style="padding: 20px; text-align: center; color: var(--text-secondary);" data-i18n-copy>No tests match the selected filter.</div>';
    }
    return renderedSuites;
  }

  /**
   * Exit benchmark mode and restore main app
   */
  exitBenchmarkMode() {
    console.log('🚪 Exiting benchmark mode...');

    try {
      this.closeBenchmarkInterface();
      console.log('✅ Benchmark mode exited');
    } catch (error) {
      console.error('❌ Failed to exit benchmark mode:', error);
    }
  }

  /**
   * Generate complete benchmark HTML with menu system
   */
  generateBenchmarkHTML() {
    return `
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>CodeXomics Benchmark</title>
    <style>
        :root {
            --primary-color: #3498db;
            --primary-hover: #2980b9;
            --bg-primary: #ffffff;
            --bg-secondary: #f8f9fa;
            --border-color: #dee2e6;
            --text-primary: #2c3e50;
            --text-secondary: #6c757d;
        }

        * { margin: 0; padding: 0; box-sizing: border-box; }
        
        body {
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
            color: #333;
            line-height: 1.6;
            height: 100vh;
            overflow: hidden;
        }

        .menu-bar {
            background: linear-gradient(135deg, #2c3e50 0%, #34495e 100%);
            color: white;
            padding: 0;
            border-bottom: 2px solid #3498db;
            display: flex;
            align-items: center;
            height: 40px;
            position: relative;
            z-index: 1000;
        }

        .menu-item {
            padding: 10px 15px;
            cursor: pointer;
            transition: background 0.3s ease;
            position: relative;
            height: 100%;
            display: flex;
            align-items: center;
        }

        .menu-item:hover { background: rgba(52, 152, 219, 0.3); }
        .menu-item.active { background: rgba(52, 152, 219, 0.5); }

        .dropdown-menu {
            position: absolute;
            top: 100%;
            left: 0;
            background: white;
            border: 1px solid #ddd;
            border-radius: 0 0 5px 5px;
            box-shadow: 0 4px 15px rgba(0,0,0,0.2);
            display: none;
            min-width: 200px;
            z-index: 1001;
        }

        .dropdown-menu.show { display: block; }

        .dropdown-item {
            padding: 10px 15px;
            cursor: pointer;
            color: #333;
            border-bottom: 1px solid #f0f0f0;
            transition: background 0.2s ease;
        }

        .dropdown-item:hover { background: #f8f9fa; }
        .dropdown-separator { height: 1px; background: #e9ecef; margin: 5px 0; }

        button {
            border: none;
            border-radius: 6px;
            cursor: pointer;
            transition: all 0.3s ease;
            font-weight: 500;
        }

        button:hover { transform: translateY(-1px); box-shadow: 0 4px 12px rgba(0,0,0,0.15); }
        button:disabled { opacity: 0.5; cursor: not-allowed; transform: none; box-shadow: none; }
    </style>
</head>
<body>
    <!-- Menu Bar -->
    <div class="menu-bar">
        <div class="menu-item" data-menu="file">
            File
            <div class="dropdown-menu" id="fileMenu">
                <div class="dropdown-item" onclick="benchmarkApp.newBenchmark()">🆕 New Benchmark</div>
                <div class="dropdown-item" onclick="benchmarkApp.saveBenchmark()">💾 Save Results (JSON)</div>
                <div class="dropdown-item" onclick="benchmarkApp.exportResults()">📤 Export Detailed Results</div>
                <div class="dropdown-item" onclick="benchmarkApp.exportCSV()">📄 Export CSV</div>
                <div class="dropdown-item" onclick="benchmarkApp.exportHTMLReport()">🌐 Export HTML Report</div>
                <div class="dropdown-item" onclick="benchmarkApp.exportBasicResults()">📄 Export Basic Results</div>
                <div class="dropdown-item" onclick="benchmarkApp.exportDetailedLLMInteractions()">🤖 Export LLM Interactions Only</div>
                <div class="dropdown-separator"></div>
                <div class="dropdown-item" onclick="benchmarkApp.closeWindow()">❌ Close</div>
            </div>
        </div>

        <div class="menu-item" data-menu="edit">
            Edit
            <div class="dropdown-menu" id="editMenu">
                <div class="dropdown-item" onclick="benchmarkApp.copyResults()">📋 Copy Results</div>
                <div class="dropdown-item" onclick="benchmarkApp.selectAllTests()">🎯 Select All Tests</div>
                <div class="dropdown-item" onclick="benchmarkApp.clearSelection()">🔄 Clear Selection</div>
            </div>
        </div>

        <div class="menu-item" data-menu="benchmark">
            Benchmark
            <div class="dropdown-menu" id="benchmarkMenu">
                <div class="dropdown-item" onclick="benchmarkApp.runQuickBenchmark()">⚡ Quick Benchmark</div>
                <div class="dropdown-separator"></div>
                <div class="dropdown-item" onclick="benchmarkApp.togglePauseBenchmark()" id="pauseBenchmarkMenu">⏸️ Pause / Resume</div>
                <div class="dropdown-item" onclick="benchmarkApp.stopBenchmark()" id="stopBenchmarkMenu">⏹️ Stop Benchmark</div>
            </div>
        </div>

        <div class="menu-item" data-menu="help">
            Help
            <div class="dropdown-menu" id="helpMenu">
                <div class="dropdown-item" onclick="benchmarkApp.showAbout()">ℹ️ About</div>
            </div>
        </div>

        <div style="margin-left: auto; padding-right: 15px; display: flex; align-items: center; gap: 8px; font-size: 12px;">
            <span id="statusIndicator" style="width: 8px; height: 8px; border-radius: 50%; background: #27ae60;"></span>
            <span id="statusText">Ready</span>
        </div>
    </div>

    <!-- Main Container -->
    <div style="height: calc(100vh - 40px); display: flex; flex-direction: column;">
        <!-- Header -->
        <div style="background: rgba(255, 255, 255, 0.95); padding: 20px 30px; border-bottom: 1px solid rgba(0,0,0,0.1);">
            <h1 style="color: #2c3e50; font-size: 24px; margin-bottom: 5px;">🧪 CodeXomics Benchmark</h1>
            <div style="color: #6c757d; font-size: 14px;">LLM Instruction Following Benchmark — comprehensive testing of instruction following capabilities</div>
        </div>

        <!-- Content -->
        <div style="flex: 1; padding: 20px; overflow-y: auto; background: rgba(255, 255, 255, 0.9);">
            <!-- Configuration Section -->
            <div id="configSection" style="background: white; border-radius: 12px; padding: 25px; margin-bottom: 20px; box-shadow: 0 4px 20px rgba(0,0,0,0.1);">
                <h2 style="color: #2c3e50; font-size: 18px; margin-bottom: 15px; border-bottom: 2px solid #3498db; padding-bottom: 8px;">⚙️ Configuration</h2>
                <div style="display: grid; grid-template-columns: 2fr 1fr; gap: 25px;">
                    <div>
                        <h3 style="color: #34495e; font-size: 14px; margin-bottom: 12px;">Test Suites</h3>
                        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px;">
                            <label style="display: flex; align-items: center; gap: 8px; cursor: pointer; font-size: 13px;">
                                <input type="checkbox" id="suite-automatic_simple" checked> ⚙️ Automatic Simple Tests <small id="count-automatic_simple">(... tests)</small>
                            </label>
                            <label style="display: flex; align-items: center; gap: 8px; cursor: pointer; font-size: 13px;">
                                <input type="checkbox" id="suite-automatic_complex" checked> 🔧 Automatic Complex Tests <small id="count-automatic_complex">(... tests)</small>
                            </label>
                            <label style="display: flex; align-items: center; gap: 8px; cursor: pointer; font-size: 13px;">
                                <input type="checkbox" id="suite-manual_suite"> 👥 Manual Tests <small id="count-manual_suite">(... tests)</small>
                            </label>
                            <label style="display: flex; align-items: center; gap: 8px; cursor: pointer; font-size: 13px;">
                                <input type="checkbox" id="suite-manual_complex"> 🧠 Manual Complex Tests <small id="count-manual_complex">(... tests)</small>
                            </label>
                        </div>
                    </div>
                    <div>
                        <h3 style="color: #34495e; font-size: 14px; margin-bottom: 12px;">Options</h3>
                        <div style="display: flex; flex-direction: column; gap: 8px;">
                            <label style="display: flex; align-items: center; gap: 8px; font-size: 13px;">
                                <input type="checkbox" id="generateReport" checked> Generate Report
                            </label>
                            <label style="display: flex; align-items: center; gap: 8px; font-size: 13px;">
                                <input type="checkbox" id="includeCharts" checked> Include Charts
                            </label>
                            <label style="display: flex; align-items: center; gap: 8px; font-size: 13px;">
                                <input type="checkbox" id="includeRawData"> Include Raw Data
                            </label>
                            <label style="display: flex; align-items: center; gap: 8px; font-size: 13px;">
                                <input type="checkbox" id="includeLLMInteractions" checked> Include LLM Interactions
                            </label>
                            <label style="display: flex; align-items: center; gap: 8px; font-size: 13px;">
                                <input type="checkbox" id="llmInteractionsFailedOnly"> Only Failed LLM Interactions
                            </label>
                            <label style="display: flex; align-items: center; gap: 8px; font-size: 13px;">
                                <input type="checkbox" id="stopOnError"> Stop on Error
                            </label>
                            <label style="display: flex; align-items: center; gap: 8px; font-size: 13px;">
                                <input type="checkbox" id="verboseLogging"> Verbose Logging
                            </label>
                        </div>
                        <div style="margin-top: 12px;">
                            <label style="color: #34495e; font-size: 13px; margin-bottom: 4px; display: block;">Timeout:</label>
                            <select id="testTimeout" style="width: 100%; padding: 8px; border: 1px solid #ddd; border-radius: 4px;">
                                <option value="-1">Use Individual Test Timeouts</option>
                                <option value="15000">15 seconds</option>
                                <option value="30000">30 seconds</option>
                                <option value="60000">60 seconds</option>
                                <option value="120000">2 minutes</option>
                                <option value="180000">3 minutes</option>
                                <option value="240000">4 minutes</option>
                                <option value="300000" selected>5 minutes</option>
                                <option value="600000">10 minutes</option>
                            </select>
                        </div>
                        <div style="margin-top: 10px;">
                            <label style="color: #34495e; font-size: 13px; margin-bottom: 4px; display: block;">Harness Mode:</label>
                            <select id="benchmarkHarnessMode" style="width: 100%; padding: 8px; border: 1px solid #ddd; border-radius: 4px;">
                                <option value="production-parity" selected>Production parity (same pipeline as ChatBox)</option>
                                <option value="oracle-assisted">Oracle-assisted (legacy controlled run)</option>
                            </select>
                        </div>
                        <div style="margin-top: 10px;">
                            <label style="color: #34495e; font-size: 13px; margin-bottom: 4px; display: block;">Batch Delay (Rate Limit):</label>
                            <select id="testDelay" style="width: 100%; padding: 8px; border: 1px solid #ddd; border-radius: 4px;">
                                <option value="0" selected>No delay</option>
                                <option value="60000">1 minute</option>
                                <option value="120000">2 minutes</option>
                                <option value="180000">3 minutes</option>
                                <option value="240000">4 minutes</option>
                                <option value="300000">5 minutes</option>
                            </select>
                        </div>
                    </div>
                </div>
                
                <div style="margin-top: 20px; text-align: center; display: flex; flex-wrap: wrap; justify-content: center; gap: 10px;">
                    <button id="startBenchmark" style="background: #3498db; color: white; border: none; padding: 12px 24px; border-radius: 6px; cursor: pointer;">
                        ▶️ Start Benchmark
                    </button>
                    <button id="pauseBenchmark" style="background: #f39c12; color: white; border: none; padding: 12px 24px; border-radius: 6px; cursor: pointer;" disabled>
                        ⏸️ Pause
                    </button>
                    <button id="stopBenchmark" style="background: #e74c3c; color: white; border: none; padding: 12px 24px; border-radius: 6px; cursor: pointer;" disabled>
                        ⏹️ Stop
                    </button>
                    <button id="exportResults" style="background: #27ae60; color: white; border: none; padding: 12px 24px; border-radius: 6px; cursor: pointer;" disabled>
                        📊 Export JSON
                    </button>
                    <button id="exportCSVReport" style="background: #16a085; color: white; border: none; padding: 12px 24px; border-radius: 6px; cursor: pointer;" disabled>
                        📄 Export CSV
                    </button>
                    <button id="exportHTMLReport" style="background: #2980b9; color: white; border: none; padding: 12px 24px; border-radius: 6px; cursor: pointer;" disabled>
                        🌐 Export HTML Report
                    </button>
                    <button id="viewDynamicToolsStats" style="background: #2c7be5; color: white; border: none; padding: 12px 24px; border-radius: 6px; cursor: pointer;" disabled title="Available after a benchmark run completes">
                        🧰 Dynamic Tools Stats
                    </button>
                </div>
            </div>

            <!-- Progress Section -->
            <div id="progressSection" style="background: white; border-radius: 12px; padding: 25px; margin-bottom: 20px; box-shadow: 0 4px 20px rgba(0,0,0,0.1); display: none;">
                <h2 style="color: #2c3e50; font-size: 18px; margin-bottom: 15px;">📊 Progress</h2>
                <div style="margin-bottom: 15px;">
                    <div style="width: 100%; height: 8px; background: #ecf0f1; border-radius: 4px; overflow: hidden;">
                        <div id="progressFill" style="height: 100%; background: linear-gradient(90deg, #3498db 0%, #27ae60 100%); width: 0%; transition: width 0.3s ease;"></div>
                    </div>
                </div>
                <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 15px;">
                    <div style="display: flex; justify-content: space-between; padding: 8px 12px; background: #f8f9fa; border-radius: 4px;">
                        <span style="color: #6c757d;">Current Suite:</span>
                        <span id="currentSuite" style="color: #2c3e50; font-weight: 600;">-</span>
                    </div>
                    <div style="display: flex; justify-content: space-between; padding: 8px 12px; background: #f8f9fa; border-radius: 4px;">
                        <span style="color: #6c757d;">Current Test:</span>
                        <span id="currentTest" style="color: #2c3e50; font-weight: 600;">-</span>
                    </div>
                    <div style="display: flex; justify-content: space-between; padding: 8px 12px; background: #f8f9fa; border-radius: 4px;">
                        <span style="color: #6c757d;">Completed:</span>
                        <span id="completedTests" style="color: #2c3e50; font-weight: 600;">0</span>
                    </div>
                    <div style="display: flex; justify-content: space-between; padding: 8px 12px; background: #f8f9fa; border-radius: 4px;">
                        <span style="color: #6c757d;">Passed:</span>
                        <span id="passedTests" style="color: #2c3e50; font-weight: 600;">0</span>
                    </div>
                    <div style="display: flex; justify-content: space-between; padding: 8px 12px; background: #f8f9fa; border-radius: 4px;">
                        <span style="color: #6c757d;">Failed:</span>
                        <span id="failedTests" style="color: #2c3e50; font-weight: 600;">0</span>
                    </div>
                    <div style="display: flex; justify-content: space-between; padding: 8px 12px; background: #e3f2fd; border-radius: 4px; border-left: 4px solid #2196f3;">
                        <span style="color: #1565c0; font-weight: 500;">Progress:</span>
                        <span id="progressPercentage" style="color: #1565c0; font-weight: 600;">0%</span>
                    </div>
                    <div style="display: flex; justify-content: space-between; padding: 8px 12px; background: #f8f9fa; border-radius: 4px;">
                        <span style="color: #6c757d;">Elapsed:</span>
                        <span id="elapsedTime" style="color: #2c3e50; font-weight: 600;">00:00</span>
                    </div>
                    <div style="display: flex; justify-content: space-between; padding: 8px 12px; background: #e8f5e9; border-radius: 4px; border-left: 4px solid #4caf50;">
                        <span style="color: #2e7d32; font-weight: 500;">Provider:</span>
                        <span id="currentProvider" style="color: #2e7d32; font-weight: 600;">-</span>
                    </div>
                    <div style="display: flex; justify-content: space-between; padding: 8px 12px; background: #e8f5e9; border-radius: 4px; border-left: 4px solid #4caf50;">
                        <span style="color: #2e7d32; font-weight: 500;">Model:</span>
                        <span id="currentModel" style="color: #2e7d32; font-weight: 600;">-</span>
                    </div>
                    <div style="display: flex; justify-content: space-between; padding: 8px 12px; background: #e8f5e9; border-radius: 4px; border-left: 4px solid #4caf50;">
                        <span style="color: #2e7d32; font-weight: 500;">Multi-Agent:</span>
                        <span id="currentAgentMode" style="color: #2e7d32; font-weight: 600;">-</span>
                    </div>
                </div>
            </div>

            <!-- Results Section -->
            <div id="resultsSection" style="background: white; border-radius: 12px; padding: 25px; box-shadow: 0 4px 20px rgba(0,0,0,0.1); display: none;">
                <h2 style="color: #2c3e50; font-size: 18px; margin-bottom: 15px;">📈 Results</h2>
                <div id="resultsContent"></div>
            </div>
        </div>
    </div>

    <script>
        class BenchmarkApp {
            constructor() {
                this.isRunning = false;
                this.currentResults = null;
                this.benchmarkManager = null;
                this.startTime = null;
                
                this.initializeApp();
                this.setupEventListeners();
            }

                async initializeApp() {
                    try {
                        // Try different ways to access the parent application
                        let parentApp = null;
                        
                        if (window.opener) {
                            parentApp = window.opener.genomeBrowser || 
                                       window.opener.genomeApp || 
                                       window.opener.app;
                        }
                        
                        if (parentApp && typeof parentApp.initializeBenchmarkSystemOnDemand === 'function') {
                            console.log('🔗 Connecting to parent application...');
                            this.benchmarkManager = await parentApp.initializeBenchmarkSystemOnDemand();
                            
                            if (this.benchmarkManager) {
                                this.updateStatus('ready', 'System Ready');
                                console.log('✅ Benchmark system connected');
                            } else {
                                throw new Error('Failed to initialize benchmark system');
                            }
                        } else {
                            throw new Error('Parent application not available or missing initializeBenchmarkSystemOnDemand method');
                        }
                    } catch (error) {
                        console.error('❌ Failed to initialize:', error);
                        this.updateStatus('error', 'Initialization Failed');
                        alert('Failed to connect to parent application: ' + error.message);
                    }
                }

            setupEventListeners() {
                // Menu handling
                document.querySelectorAll('.menu-item').forEach(item => {
                    item.addEventListener('click', (e) => {
                        e.stopPropagation();
                        this.toggleMenu(item);
                    });
                });

                document.addEventListener('click', () => this.closeAllMenus());

                // Button handlers
                document.getElementById('startBenchmark').onclick = () => this.startBenchmark();
                document.getElementById('pauseBenchmark').onclick = () => this.togglePauseBenchmark();
                document.getElementById('stopBenchmark').onclick = () => this.stopBenchmark();
                document.getElementById('exportResults').onclick = () => this.exportResults();
                document.getElementById('exportCSVReport').onclick = () => this.exportCSV();
                document.getElementById('exportHTMLReport').onclick = () => this.exportHTMLReport();
                document.getElementById('viewDynamicToolsStats').onclick = () => this.showDynamicToolsStats();

                // Receive results posted from BenchmarkManager.showBenchmarkResults()
                window.addEventListener('message', (event) => {
                    if (event?.data?.type === 'benchmark-results' && event.data.data) {
                        this.currentResults = event.data.data;
                        this.displayResults(this.currentResults);
                        this.syncResultButtons();
                    }
                });

                // Keyboard shortcuts
                document.addEventListener('keydown', (e) => {
                    if (e.ctrlKey || e.metaKey) {
                        switch (e.key) {
                            case 'n': e.preventDefault(); this.newBenchmark(); break;
                            case 's': e.preventDefault(); this.saveBenchmark(); break;
                            case 'c': e.preventDefault(); this.copyResults(); break;
                            case 'a': e.preventDefault(); this.selectAllTests(); break;
                        }
                    }
                });
            }

            toggleMenu(menuItem) {
                const menuData = menuItem.dataset.menu;
                const dropdown = document.getElementById(menuData + 'Menu');
                
                this.closeAllMenus();
                dropdown.classList.add('show');
                menuItem.classList.add('active');
            }

            closeAllMenus() {
                document.querySelectorAll('.dropdown-menu').forEach(menu => menu.classList.remove('show'));
                document.querySelectorAll('.menu-item').forEach(item => item.classList.remove('active'));
            }

            updateStatus(type, message) {
                const indicator = document.getElementById('statusIndicator');
                const text = document.getElementById('statusText');
                
                const colors = {
                    ready: '#27ae60',
                    running: '#f39c12', 
                    error: '#e74c3c'
                };
                
                indicator.style.background = colors[type] || colors.ready;
                text.textContent = message;
            }

            // File Menu Actions
            newBenchmark() {
                if (this.isRunning) {
                    if (!confirm('Stop current benchmark and create new one?')) return;
                    this.stopBenchmark();
                }
                
                // Reset configuration
                document.querySelectorAll('input[type="checkbox"]').forEach(cb => {
                    cb.checked = cb.id.includes('automatic_simple') || 
                                cb.id === 'generateReport' ||
                                cb.id === 'includeCharts';
                });
                
                // Show config section
                document.getElementById('configSection').style.display = 'block';
                document.getElementById('progressSection').style.display = 'none';
                document.getElementById('resultsSection').style.display = 'none';
                
                this.updateStatus('ready', 'New Benchmark Ready');
            }

            saveBenchmark() {
                if (!this.currentResults) {
                    alert('No results to save');
                    return;
                }
                
                try {
                    this.downloadJSON(this.currentResults, 'benchmark-results');
                } catch (error) {
                    console.error('Failed to save benchmark:', error);
                    alert('Failed to save benchmark: ' + error.message);
                }
            }

            exportResults() {
                if (!this.currentResults) {
                    alert('No results to export');
                    return;
                }
                
                try {
                    // Export detailed LLM interaction data
                    const failedOnly = document.getElementById('llmInteractionsFailedOnly')?.checked === true;
                    const detailedInteractions = this.extractAllLLMInteractionData(this.currentResults, { failedOnly });
                    
                    // Clean the benchmark results to avoid circular references
                    const cleanBenchmarkResults = this.cleanDataForExport(this.currentResults);
                    
                    // Create comprehensive export data
                    const exportData = {
                        metadata: {
                            exportTimestamp: new Date().toISOString(),
                            benchmarkTimestamp: this.currentResults.startTime,
                            totalTests: this.currentResults.overallStats?.totalTests || 0,
                            totalInteractions: detailedInteractions.length,
                            exportType: 'detailed_benchmark_results_with_llm_interactions',
                            failedOnly: failedOnly,
                            version: '1.0.0'
                        },
                        
                        // Summary statistics
                        summary: {
                            totalInteractions: detailedInteractions.length,
                            successfulInteractions: detailedInteractions.filter(i => !i.analysis?.isError).length,
                            failedInteractions: detailedInteractions.filter(i => i.analysis?.isError).length,
                            averageResponseTime: this.calculateAverageResponseTime(detailedInteractions),
                            totalConsoleLogs: detailedInteractions.reduce((sum, i) => sum + (i.detailedLogs?.totalLogs || 0), 0)
                        },
                        
                        // Complete interaction data (cleaned)
                        llmInteractions: this.cleanDataForExport(detailedInteractions),
                        
                        // Complete benchmark results for context (cleaned)
                        benchmarkResults: cleanBenchmarkResults
                    };

                    this.downloadJSONSafe(exportData, 'benchmark-detailed-export');
                    
                    console.log('📤 Detailed benchmark results with LLM interactions exported');
                    this.updateStatus('ready', 'Results exported successfully');
                    setTimeout(() => this.updateStatus('ready', 'System Ready'), 2000);
                    
                } catch (error) {
                    console.error('Failed to export detailed results:', error);
                    alert('Failed to export detailed results: ' + error.message);
                    // Fallback to basic export
                    try {
                        const cleanResults = this.cleanDataForExport(this.currentResults);
                        this.downloadJSONSafe(cleanResults, 'benchmark-basic-export-fallback');
                    } catch (fallbackError) {
                        console.error('Fallback export also failed:', fallbackError);
                        alert('Export failed completely: ' + fallbackError.message);
                    }
                }
            }

            closeWindow() {
                if (this.isRunning && !confirm('Stop benchmark and close?')) return;
                window.close();
            }

            /**
             * Extract all LLM interaction data from benchmark results
             * Enhanced to extract data from multiple sources including incomplete/timeout scenarios
             */
            extractAllLLMInteractionData(results, options = {}) {
                const interactions = [];
                
                if (results.testSuiteResults) {
                    results.testSuiteResults.forEach(suite => {
                        if (suite.testResults) {
                            suite.testResults.forEach(test => {
                                let interaction = null;

                                // Primary source: dedicated llmInteractionData field
                                if (test.llmInteractionData) {
                                    interaction = {
                                        ...test.llmInteractionData,
                                        testInfo: {
                                            testId: test.testId,
                                            testNumber: test.testNumber,
                                            testName: test.testName,
                                            suiteId: test.suiteId,
                                            score: test.score,
                                            success: test.success,
                                            duration: test.duration,
                                            status: test.status
                                        }
                                    };
                                } else if (test.llmInteractionDataSummary) {
                                    // Secondary source: summary from slim results
                                    interaction = {
                                        testId: test.llmInteractionDataSummary.testId,
                                        testName: test.llmInteractionDataSummary.testName,
                                        request: {
                                            provider: test.llmInteractionDataSummary.requestProvider,
                                            model: test.llmInteractionDataSummary.requestModel,
                                            systemPromptLength: test.llmInteractionDataSummary.requestSystemPromptLength,
                                            contextLength: test.llmInteractionDataSummary.requestContextLength,
                                        },
                                        response: {
                                            responseTime: test.llmInteractionDataSummary.responseTime,
                                            executionRounds: test.llmInteractionDataSummary.executionRounds,
                                            tokenUsage: test.llmInteractionDataSummary.tokenUsage,
                                            _summaryOnly: true,
                                            _diskPath: test.llmInteractionDataSummary.diskPath,
                                        },
                                        analysis: {
                                            isError: test.llmInteractionDataSummary.analysisIsError,
                                            errorType: test.llmInteractionDataSummary.analysisErrorType,
                                            confidence: test.llmInteractionDataSummary.analysisConfidence,
                                        },
                                        testInfo: {
                                            testId: test.testId,
                                            testNumber: test.testNumber,
                                            testName: test.testName,
                                            suiteId: test.suiteId,
                                            score: test.score,
                                            success: test.success,
                                            duration: test.duration,
                                            status: test.status
                                        }
                                    };
                                } else {
                                    // Fallback: construct interaction data from available test fields
                                    interaction = this.reconstructLLMInteractionFromTest(test);
                                }

                                if (interaction && (!options.failedOnly || this.isFailedLLMInteraction(interaction))) {
                                    interactions.push(interaction);
                                }
                            });
                        }
                    });
                }
                
                return interactions;
            }

            isFailedLLMInteraction(interaction) {
                return (
                    interaction.analysis?.isError === true ||
                    interaction.testInfo?.success === false ||
                    interaction.testInfo?.status === 'failed'
                );
            }

            /**
             * Reconstruct LLM interaction data from test result fields
             * Used when dedicated llmInteractionData is not available
             */
            reconstructLLMInteractionFromTest(test) {
                // Skip if no meaningful data is available
                if (!test.llmResponse && !test.actualResult && !test.errors?.length && !test.metrics) {
                    return null;
                }

                const interaction = {
                    // Reconstruct request information
                    request: {
                        prompt: test.details?.instruction || 'Test: ' + test.testName,
                        timestamp: new Date(test.startTime || Date.now()).toISOString(),
                        requestId: 'reconstructed_' + test.testId + '_' + Date.now(),
                        testContext: {
                            expectedResult: test.expectedResult,
                            maxScore: test.maxScore,
                            testType: test.type || 'unknown'
                        }
                    },

                    // Reconstruct response information
                    response: {
                        content: test.llmResponse || null,
                        responseTime: test.metrics?.responseTime || test.duration || 0,
                        timestamp: new Date(test.endTime || Date.now()).toISOString(),
                        responseId: 'reconstructed_resp_' + test.testId + '_' + Date.now(),
                        
                        // Extract function calls if available
                        toolCalls: this.extractToolCallsFromResult(test.actualResult),
                        
                        // Response metadata
                        tokenCount: test.metrics?.tokenCount || 0,
                        responseLength: test.metrics?.responseLength || 0,
                        functionCallsCount: test.metrics?.functionCallsCount || 0
                    },

                    // Reconstruct analysis information
                    analysis: {
                        correctToolUsed: test.success && test.actualResult?.tool_name,
                        parametersCorrect: test.success,
                        taskCompleted: test.success,
                        isError: test.status === 'error' || test.errors?.length > 0,
                        errorDetails: test.errors?.join('; ') || null,
                        confidence: test.metrics?.confidence || null,
                        score: test.score || 0,
                        maxScore: test.maxScore || 100,
                        successRate: test.success ? 100 : 0
                    },

                    // Reconstruct detailed logs
                    detailedLogs: {
                        totalLogs: (test.errors?.length || 0) + (test.warnings?.length || 0) + 1,
                        consoleLogs: [
                            'Test ' + test.testId + ' (' + test.testName + ') executed',
                            ...(test.errors || []).map(error => 'ERROR: ' + error),
                            ...(test.warnings || []).map(warning => 'WARNING: ' + warning),
                            'Result: ' + test.status + ' (score: ' + test.score + '/' + test.maxScore + ')'
                        ],
                        errorLogs: test.errors || [],
                        warningLogs: test.warnings || [],
                        performanceLogs: test.metrics ? [
                            'Response time: ' + (test.metrics.responseTime || test.duration) + 'ms',
                            'Token count: ' + (test.metrics.tokenCount || 'unknown'),
                            'Function calls: ' + (test.metrics.functionCallsCount || 0)
                        ] : []
                    },

                    // Test context information
                    testInfo: {
                        testId: test.testId,
                        testNumber: test.testNumber,
                        testName: test.testName,
                        suiteId: test.suiteId,
                        score: test.score,
                        success: test.success,
                        duration: test.duration,
                        status: test.status,
                        
                        // Additional context
                        startTime: test.startTime,
                        endTime: test.endTime,
                        expectedResult: test.expectedResult,
                        actualResult: test.actualResult
                    }
                };

                return interaction;
            }

            /**
             * Extract tool calls from actualResult
             */
            extractToolCallsFromResult(actualResult) {
                if (!actualResult) return [];

                const toolCalls = [];

                // Handle direct tool call format
                if (actualResult.tool_name) {
                    toolCalls.push({
                        tool: actualResult.tool_name,
                        parameters: actualResult.parameters || {},
                        result: actualResult.result || 'executed'
                    });
                }

                // Handle array of function calls
                if (Array.isArray(actualResult)) {
                    actualResult.forEach(call => {
                        if (call.tool_name) {
                            toolCalls.push({
                                tool: call.tool_name,
                                parameters: call.parameters || {},
                                result: call.result || 'executed'
                            });
                        }
                    });
                }

                // Handle functionCalls array
                if (actualResult.functionCalls && Array.isArray(actualResult.functionCalls)) {
                    actualResult.functionCalls.forEach(call => {
                        if (call.tool_name || call.name) {
                            toolCalls.push({
                                tool: call.tool_name || call.name,
                                parameters: call.parameters || call.args || {},
                                result: call.result || 'executed'
                            });
                        }
                    });
                }

                return toolCalls;
            }

            /**
             * Calculate average response time from interactions
             */
            calculateAverageResponseTime(interactions) {
                const responseTimes = interactions
                    .map(i => i.response?.responseTime)
                    .filter(time => time && time > 0);
                
                if (responseTimes.length === 0) return 0;
                
                return responseTimes.reduce((sum, time) => sum + time, 0) / responseTimes.length;
            }

            /**
             * Safe JSON serialization that handles circular references
             */
            safeJSONStringify(obj, space = 2) {
                const seen = new WeakSet();
                return JSON.stringify(obj, (key, value) => {
                    if (typeof value === "object" && value !== null) {
                        if (seen.has(value)) {
                            return "[Circular Reference]";
                        }
                        seen.add(value);
                    }
                    // Filter out potentially problematic properties
                    if (key === 'genomeBrowser' || key === 'fileManager' || key === 'app' || key === 'chatManager' || key === 'configManager') {
                        return "[Object Reference Removed]";
                    }
                    // Filter out DOM elements and functions
                    if (typeof value === 'function') {
                        return "[Function]";
                    }
                    if (value instanceof Element || value instanceof Node) {
                        return "[DOM Element]";
                    }
                    return value;
                }, space);
            }

            /**
             * Clean data for safe export by removing circular references and problematic objects
             */
            cleanDataForExport(data) {
                if (!data) return data;
                
                // Create a deep copy while filtering out problematic properties
                const cleanData = JSON.parse(this.safeJSONStringify(data));
                return cleanData;
            }

            /**
             * Safe download JSON method using safe serialization
             */
            downloadJSONSafe(data, filename) {
                try {
                    const jsonString = this.safeJSONStringify(data, 2);
                    const blob = new Blob([jsonString], {type: 'application/json'});
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = filename + '.json';
                    a.click();
                    URL.revokeObjectURL(url);
                } catch (error) {
                    console.error('Download failed:', error);
                    throw new Error('Failed to serialize data for download: ' + error.message);
                }
            }

            /**
             * Export basic benchmark results
             */
            exportBasicResults() {
                if (!this.currentResults) {
                    alert('No results to export');
                    return;
                }
                
                try {
                    const cleanResults = this.cleanDataForExport(this.currentResults);
                    this.downloadJSONSafe(cleanResults, 'benchmark-basic-results');
                    console.log('📄 Basic benchmark results exported');
                    this.updateStatus('ready', 'Basic results exported');
                    setTimeout(() => this.updateStatus('ready', 'System Ready'), 2000);
                } catch (error) {
                    console.error('Failed to export basic results:', error);
                    alert('Failed to export basic results: ' + error.message);
                }
            }

            /**
             * Export detailed LLM interaction data only
             */
            exportDetailedLLMInteractions() {
                if (!this.currentResults) {
                    alert('No benchmark results available to export');
                    return;
                }

                try {
                    // Extract all LLM interaction data
                    const failedOnly = document.getElementById('llmInteractionsFailedOnly')?.checked === true;
                    const detailedInteractions = this.extractAllLLMInteractionData(this.currentResults, { failedOnly });
                    
                    if (detailedInteractions.length === 0) {
                        alert('No LLM interaction data found in results');
                        return;
                    }
                    
                    // Clean interactions data to avoid circular references
                    const cleanInteractions = this.cleanDataForExport(detailedInteractions);
                    
                    // Create comprehensive export data focused on interactions
                    const exportData = {
                        metadata: {
                            exportTimestamp: new Date().toISOString(),
                            benchmarkTimestamp: this.currentResults.startTime,
                            totalTests: this.currentResults.overallStats?.totalTests || 0,
                            totalInteractions: detailedInteractions.length,
                            exportType: 'llm_interactions_only',
                            failedOnly: failedOnly,
                            version: '1.0.0'
                        },
                        
                        // Summary statistics
                        summary: {
                            totalInteractions: detailedInteractions.length,
                            successfulInteractions: detailedInteractions.filter(i => !i.analysis?.isError).length,
                            failedInteractions: detailedInteractions.filter(i => i.analysis?.isError).length,
                            averageResponseTime: this.calculateAverageResponseTime(detailedInteractions),
                            totalConsoleLogs: detailedInteractions.reduce((sum, i) => sum + (i.detailedLogs?.totalLogs || 0), 0)
                        },
                        
                        // Complete interaction data (cleaned)
                        interactions: cleanInteractions
                    };

                    this.downloadJSONSafe(exportData, failedOnly ? 'llm-interactions-failed' : 'llm-interactions-detailed');
                    
                    console.log('🤖 Detailed LLM interactions exported');
                    this.updateStatus('ready', 'LLM interactions exported');
                    setTimeout(() => this.updateStatus('ready', 'System Ready'), 2000);
                    
                } catch (error) {
                    console.error('Failed to export detailed interactions:', error);
                    alert('Failed to export detailed interactions: ' + error.message);
                }
            }

            // Edit Menu Actions
            copyResults() {
                if (!this.currentResults) {
                    alert('No results to copy');
                    return;
                }
                
                const text = this.safeJSONStringify(this.currentResults, 2);
                navigator.clipboard.writeText(text).then(() => {
                    this.updateStatus('ready', 'Results copied');
                    setTimeout(() => this.updateStatus('ready', 'System Ready'), 2000);
                });
            }

            exportCSV() {
                if (!this.currentResults || !this.benchmarkManager?.framework) {
                    alert('No results to export');
                    return;
                }
                try {
                    const csv = this.benchmarkManager.framework.exportResults('csv', { run: this.currentResults });
                    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = 'benchmark-results.csv';
                    a.click();
                    URL.revokeObjectURL(url);
                } catch (error) {
                    alert('Failed to export CSV: ' + error.message);
                }
            }

            exportHTMLReport() {
                if (!this.currentResults || !this.benchmarkManager?.framework) {
                    alert('No results to export');
                    return;
                }
                try {
                    const html = this.benchmarkManager.framework.exportResults('html', {
                        run: this.currentResults,
                        includeCharts: document.getElementById('includeCharts')?.checked !== false,
                        includeRawData: document.getElementById('includeRawData')?.checked === true,
                        includeLLMInteractions: document.getElementById('includeLLMInteractions')?.checked !== false,
                        llmInteractionsFailedOnly: document.getElementById('llmInteractionsFailedOnly')?.checked === true,
                    });
                    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = 'benchmark-report.html';
                    a.click();
                    URL.revokeObjectURL(url);
                } catch (error) {
                    alert('Failed to export HTML report: ' + error.message);
                }
            }

            syncResultButtons() {
                const hasResults = Boolean(this.currentResults);
                ['exportResults', 'exportCSVReport', 'exportHTMLReport'].forEach(id => {
                    const el = document.getElementById(id);
                    if (el) el.disabled = !hasResults;
                });
                this.setDynamicToolsStatsButtonEnabled(hasResults);
            }

            selectAllTests() {
                document.querySelectorAll('input[id^="suite-"]').forEach(cb => cb.checked = true);
                this.updateStatus('ready', 'All tests selected');
                setTimeout(() => this.updateStatus('ready', 'System Ready'), 2000);
            }

            clearSelection() {
                document.querySelectorAll('input[id^="suite-"]').forEach(cb => cb.checked = false);
                this.updateStatus('ready', 'Selection cleared');
                setTimeout(() => this.updateStatus('ready', 'System Ready'), 2000);
            }

            // Benchmark Menu Actions
            runQuickBenchmark() {
                document.querySelectorAll('input[id^="suite-"]').forEach(cb => {
                    cb.checked = cb.id.includes('automatic_simple') || 
                                cb.id.includes('automatic_complex');
                });
                this.startBenchmark();
            }

            togglePauseBenchmark() {
                if (!this.isRunning || !this.benchmarkManager?.framework) return;
                const pauseBtn = document.getElementById('pauseBenchmark');
                if (this.benchmarkManager.framework.isPaused) {
                    this.benchmarkManager.framework.resumeBenchmark();
                    if (pauseBtn) pauseBtn.innerHTML = '⏸️ Pause';
                    this.updateStatus('running', 'Running Benchmark');
                } else {
                    this.benchmarkManager.framework.pauseBenchmark();
                    if (pauseBtn) pauseBtn.innerHTML = '▶️ Resume';
                    this.updateStatus('running', 'Benchmark Paused');
                }
            }

            async startBenchmark() {
                if (this.isRunning || !this.benchmarkManager) return;

                const selectedSuites = [];
                document.querySelectorAll('input[id^="suite-"]:checked').forEach(cb => {
                    selectedSuites.push(cb.id.replace('suite-', ''));
                });
                if (selectedSuites.length === 0) {
                    alert('Please select at least one test suite before starting.');
                    return;
                }

                try {
                    this.isRunning = true;
                    this.startTime = Date.now();
                    
                    // Update UI
                    document.getElementById('startBenchmark').disabled = true;
                    document.getElementById('pauseBenchmark').disabled = false;
                    document.getElementById('pauseBenchmark').innerHTML = '⏸️ Pause';
                    document.getElementById('stopBenchmark').disabled = false;
                    this.setDynamicToolsStatsButtonEnabled(false);
                    document.getElementById('progressSection').style.display = 'block';
                    
                    // Reset progress counters for new benchmark run
                    this.resetProgressCounters();

                    // Display current model information
                    this.updateModelInfo();
                    
                    this.updateStatus('running', 'Running Benchmark');

                    this.elapsedInterval = setInterval(() => {
                        const elapsedEl = document.getElementById('elapsedTime');
                        if (elapsedEl && this.startTime && this.isRunning) {
                            const elapsed = Date.now() - this.startTime;
                            const m = Math.floor(elapsed / 60000);
                            const s = Math.floor((elapsed % 60000) / 1000);
                            elapsedEl.textContent = m.toString().padStart(2, '0') + ':' + s.toString().padStart(2, '0');
                        }
                    }, 1000);

                    const timeoutRaw = parseInt(document.getElementById('testTimeout').value, 10);
                    const options = {
                        suites: selectedSuites,
                        generateReport: document.getElementById('generateReport').checked,
                        includeCharts: document.getElementById('includeCharts').checked,
                        includeRawData: document.getElementById('includeRawData')?.checked === true,
                        includeLLMInteractions: document.getElementById('includeLLMInteractions')?.checked !== false,
                        llmInteractionsFailedOnly: document.getElementById('llmInteractionsFailedOnly')?.checked === true,
                        stopOnError: document.getElementById('stopOnError').checked,
                        verboseLogging: document.getElementById('verboseLogging')?.checked === true,
                        timeout: timeoutRaw === -1 ? null : timeoutRaw,
                        useIndividualTimeouts: timeoutRaw === -1,
                        testDelay: parseInt(document.getElementById('testDelay')?.value || '0', 10),
                        harnessMode: document.getElementById('benchmarkHarnessMode')?.value || 'production-parity',
                        onProgress: (progress, suiteId, suiteResult) => this.updateMainWindowProgress(progress, suiteId, suiteResult),
                        onTestProgress: (progress, testId, testResult, suiteId, testNumber) => this.updateMainWindowTestProgress(progress, testId, testResult, suiteId, testNumber)
                    };

                    console.log('🧪 Starting benchmark:', options);
                    const results = await this.benchmarkManager.framework.runAllBenchmarks(options);
                    
                    this.currentResults = results;
                    this.displayResults(results);
                    this.updateStatus('ready', results.stoppedByUser ? 'Benchmark Stopped' : 'Benchmark Completed');
                    
                } catch (error) {
                    console.error('❌ Benchmark failed:', error);
                    this.updateStatus('error', 'Benchmark Failed');
                    alert('Benchmark failed: ' + error.message);
                } finally {
                    this.isRunning = false;
                    if (this.elapsedInterval) {
                        clearInterval(this.elapsedInterval);
                        this.elapsedInterval = null;
                    }
                    document.getElementById('startBenchmark').disabled = false;
                    document.getElementById('pauseBenchmark').disabled = true;
                    document.getElementById('pauseBenchmark').innerHTML = '⏸️ Pause';
                    document.getElementById('stopBenchmark').disabled = true;
                    this.syncResultButtons();
                }
            }

            stopBenchmark() {
                if (!this.isRunning) return;
                
                this.isRunning = false;
                if (this.elapsedInterval) {
                    clearInterval(this.elapsedInterval);
                    this.elapsedInterval = null;
                }
                if (this.benchmarkManager && this.benchmarkManager.framework) {
                    this.benchmarkManager.framework.stopBenchmark();
                }
                
                this.updateStatus('ready', 'Benchmark Stopped');
                
                // Update UI
                document.getElementById('startBenchmark').disabled = false;
                document.getElementById('pauseBenchmark').disabled = true;
                document.getElementById('pauseBenchmark').innerHTML = '⏸️ Pause';
                document.getElementById('stopBenchmark').disabled = true;
            }

            updateProgress(progress, suiteId) {
                const progressFill = document.getElementById('progressFill');
                const currentSuite = document.getElementById('currentSuite');
                const progressPercentage = document.getElementById('progressPercentage');
                
                if (progressFill) {
                    const percentage = Math.min(100, Math.max(0, progress * 100));
                    progressFill.style.width = percentage + '%';
                }
                
                if (progressPercentage) {
                    const percentage = Math.min(100, Math.max(0, progress * 100));
                    progressPercentage.textContent = percentage.toFixed(1) + '%';
                }
                
                if (currentSuite) currentSuite.textContent = suiteId || '-';
            }

            updateTestProgress(testId, testNumber) {
                const currentTest = document.getElementById('currentTest');
                if (currentTest) currentTest.textContent = this.formatTestLabel(testNumber, testId) || '-';
            }

            /**
             * Format a test's stable suite number for display, e.g. "#12".
             * Accepts a test/result object or a bare number, and returns '' when unnumbered.
             */
            formatTestNumber(testOrNumber) {
                const number = typeof testOrNumber === 'number'
                    ? testOrNumber
                    : (testOrNumber?.testNumber ?? testOrNumber?.number);
                return number ? '#' + number : '';
            }

            /**
             * Prefix a label with the test number, e.g. "#12 Set Working Directory".
             */
            formatTestLabel(testOrNumber, label) {
                const number = this.formatTestNumber(testOrNumber);
                return number ? number + ' ' + label : String(label);
            }

            updateModelInfo() {
                const providerElement = document.getElementById('currentProvider');
                const modelElement = document.getElementById('currentModel');
                const agentModeElement = document.getElementById('currentAgentMode');

                try {
                    const chatManager = this.benchmarkManager?.framework?.chatManager;
                    const llmConfigManager = chatManager?.llmConfigManager;
                    
                    if (!llmConfigManager) {
                        if (providerElement) providerElement.textContent = 'Not configured';
                        if (modelElement) modelElement.textContent = '-';
                        if (agentModeElement) agentModeElement.textContent = '-';
                        return;
                    }

                    // Resolve the same way the request does (ChatBox selection
                    // first, then the default model) so the panel shows the
                    // model that will really run.
                    const selection = chatManager?.getChatboxModelSelection?.() || null;
                    const providerKey = selection?.providerKey || null;
                    const modelName = selection?.model || null;

                    if (providerKey && llmConfigManager.providers[providerKey]) {
                        const providerName = llmConfigManager.providers[providerKey].name || providerKey;
                        if (providerElement) providerElement.textContent = providerName;
                    } else {
                        if (providerElement) providerElement.textContent = providerKey || 'Unknown';
                    }

                    if (modelElement) modelElement.textContent = modelName || 'Unknown';
                    
                    // Update Multi-Agent status
                    if (agentModeElement) {
                        const isAgentEnabled = chatManager?.agentSystemEnabled || false;
                        agentModeElement.textContent = isAgentEnabled ? 'Enabled' : 'Disabled';
                        agentModeElement.style.color = isAgentEnabled ? '#2e7d32' : '#6c757d'; // Green for enabled, gray for disabled
                    }
                    
                    console.log('🤖 [UI Model Info] Provider: ' + providerKey + ', Model: ' + modelName + ', Multi-Agent: ' + chatManager?.agentSystemEnabled);
                } catch (error) {
                    console.warn('Failed to get model info:', error.message);
                    if (providerElement) providerElement.textContent = 'Error';
                    if (modelElement) modelElement.textContent = 'Error';
                    if (agentModeElement) agentModeElement.textContent = 'Error';
                }
            }

            resetProgressCounters() {
                const progressFill = document.getElementById('progressFill');
                const currentSuite = document.getElementById('currentSuite');
                const currentTest = document.getElementById('currentTest');
                const completedTests = document.getElementById('completedTests');
                const passedTests = document.getElementById('passedTests');
                const failedTests = document.getElementById('failedTests');
                const elapsedTime = document.getElementById('elapsedTime');
                const progressPercentage = document.getElementById('progressPercentage');
                const currentProvider = document.getElementById('currentProvider');
                const currentModel = document.getElementById('currentModel');

                if (progressFill) progressFill.style.width = '0%';
                if (currentSuite) currentSuite.textContent = '-';
                if (currentTest) currentTest.textContent = '-';
                if (completedTests) completedTests.textContent = '0';
                if (passedTests) passedTests.textContent = '0';
                if (failedTests) failedTests.textContent = '0';
                if (elapsedTime) elapsedTime.textContent = '00:00';
                if (progressPercentage) progressPercentage.textContent = '0%';
                if (currentProvider) currentProvider.textContent = '-';
                if (currentModel) currentModel.textContent = '-';
                const agentModeElement = document.getElementById('currentAgentMode');
                if (agentModeElement) {
                    agentModeElement.textContent = '-';
                    agentModeElement.style.color = '#6c757d';
                }

                this.startTime = Date.now();
            }

            updateMainWindowProgress(progress, suiteId, suiteResult) {
                const progressFill = document.getElementById('progressFill');
                const progressPercentage = document.getElementById('progressPercentage');
                const currentSuite = document.getElementById('currentSuite');

                if (progressFill) {
                    const percentage = Math.min(100, Math.max(0, progress * 100));
                    progressFill.style.width = percentage + '%';
                }
                if (progressPercentage) {
                    const percentage = Math.min(100, Math.max(0, progress * 100));
                    progressPercentage.textContent = percentage.toFixed(1) + '%';
                }
                if (currentSuite && suiteId) {
                    currentSuite.textContent = suiteId;
                }
            }

            updateMainWindowTestProgress(progress, testId, testResult, suiteId, testNumber) {
                const currentTest = document.getElementById('currentTest');
                const progressFill = document.getElementById('progressFill');
                const progressPercentage = document.getElementById('progressPercentage');

                if (currentTest && testId) {
                    currentTest.textContent = this.formatTestLabel(testNumber ?? testResult?.testNumber, testId);
                }

                if (progressFill && typeof progress === 'number') {
                    const percentage = Math.min(100, Math.max(0, progress * 100));
                    progressFill.style.width = percentage + '%';
                }
                if (progressPercentage && typeof progress === 'number') {
                    const percentage = Math.min(100, Math.max(0, progress * 100));
                    progressPercentage.textContent = percentage.toFixed(1) + '%';
                }

                // Update elapsed time
                const elapsedTime = document.getElementById('elapsedTime');
                if (elapsedTime && this.startTime) {
                    const elapsed = Date.now() - this.startTime;
                    const minutes = Math.floor(elapsed / 60000);
                    const seconds = Math.floor((elapsed % 60000) / 1000);
                    elapsedTime.textContent = \`\${minutes.toString().padStart(2, '0')}:\${seconds.toString().padStart(2, '0')}\`;
                }

                // Update individual test counts
                if (testResult && testResult.status !== 'running') {
                    const completedElement = document.getElementById('completedTests');
                    const passedElement = document.getElementById('passedTests');
                    const failedElement = document.getElementById('failedTests');

                    if (completedElement) {
                        const current = parseInt(completedElement.textContent || '0');
                        completedElement.textContent = current + 1;
                    }
                    if (testResult.success && passedElement) {
                        const current = parseInt(passedElement.textContent || '0');
                        passedElement.textContent = current + 1;
                    } else if (!testResult.success && failedElement) {
                        const current = parseInt(failedElement.textContent || '0');
                        failedElement.textContent = current + 1;
                    }
                }
            }

            displayResults(results) {
                const resultsSection = document.getElementById('resultsSection');
                const resultsContent = document.getElementById('resultsContent');
                
                resultsSection.style.display = 'block';
                this.setDynamicToolsStatsButtonEnabled(true);
                
                const stats = results.overallStats;
                resultsContent.innerHTML = \`
                    <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 15px; margin-bottom: 20px;">
                        <div style="background: var(--primary-color); color: white; padding: 20px; border-radius: 8px; text-align: center;">
                            <h3>Success Rate</h3>
                            <div style="font-size: 24px; font-weight: bold;">\${stats.overallSuccessRate.toFixed(1)}%</div>
                        </div>
                        <div style="background: #27ae60; color: white; padding: 20px; border-radius: 8px; text-align: center;">
                            <h3>Tests Passed</h3>
                            <div style="font-size: 24px; font-weight: bold;">\${stats.passedTests}/\${stats.totalTests}</div>
                        </div>
                        <div style="background: #f39c12; color: white; padding: 20px; border-radius: 8px; text-align: center;">
                            <h3>Duration</h3>
                            <div style="font-size: 24px; font-weight: bold;">\${Math.round(results.duration / 1000)}s</div>
                        </div>
                    </div>
                    \${this.renderDynamicToolsAnalysis(results)}
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 15px;">
                        <h3>Test Suite Results</h3>
                        <div style="display: flex; gap: 10px;">
                            <button id="filterAll" style="padding: 6px 12px; border: 1px solid var(--border-color); border-radius: 4px; background: var(--bg-primary); color: var(--text-primary); cursor: pointer;">All</button>
                            <button id="filterPassed" style="padding: 6px 12px; border: 1px solid var(--border-color); border-radius: 4px; background: var(--bg-primary); color: var(--text-primary); cursor: pointer;">Passed</button>
                            <button id="filterFailed" style="padding: 6px 12px; border: 1px solid var(--border-color); border-radius: 4px; background: var(--bg-primary); color: var(--text-primary); cursor: pointer;">Failed</button>
                        </div>
                    </div>
                    <div id="filteredResults">
                        \${this.renderFilteredResults(results, 'all')}
                    </div>
                \`;
                
                // Add event listeners for filter buttons
                document.getElementById('filterAll').addEventListener('click', () => {
                    document.getElementById('filteredResults').innerHTML = this.renderFilteredResults(results, 'all');
                });

                document.getElementById('filterPassed').addEventListener('click', () => {
                    document.getElementById('filteredResults').innerHTML = this.renderFilteredResults(results, 'passed');
                });

                document.getElementById('filterFailed').addEventListener('click', () => {
                    document.getElementById('filteredResults').innerHTML = this.renderFilteredResults(results, 'failed');
                });
                
                // Enable export
                document.getElementById('exportResults').disabled = false;
            }

            renderDynamicToolsAnalysis(results) {
                const analysis = results?.overallStats?.dynamicToolsAnalysis;

                if (!analysis?.available) {
                    return \`
                        <div id="dynamicToolsStatsPanel" style="border: 1px solid var(--border-color); border-radius: 8px; padding: 16px; margin-bottom: 18px; background: var(--bg-secondary);">
                            <h3 style="margin: 0 0 8px 0;">Dynamic Tools</h3>
                            <div style="font-size: 13px; color: var(--text-secondary);">
                                Dynamic tool statistics will appear here after running a benchmark with captured prompt metadata.
                            </div>
                        </div>
                    \`;
                }

                const selectedToolCount = analysis.selectedToolCount || {};
                const tokenSavings = analysis.tokenSavings || {};
                const percentSavings = analysis.percentSavings || {};
                const topPrompts = analysis.topTokenSavingPrompts || [];

                return \`
                    <div id="dynamicToolsStatsPanel" style="border: 1px solid var(--border-color); border-radius: 8px; padding: 16px; margin-bottom: 18px; background: white;">
                        <div style="display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; margin-bottom: 14px;">
                            <h3 style="margin: 0;">Dynamic Tools</h3>
                            <span style="font-size: 12px; color: var(--text-secondary);">
                                \${analysis.analyzedPrompts || 0}/\${analysis.totalPrompts || 0} prompts analyzed
                            </span>
                        </div>
                        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin-bottom: 14px;">
                            <div style="background: var(--bg-secondary); padding: 12px; border-radius: 6px;">
                                <div style="font-size: 12px; color: var(--text-secondary);">Avg Tools / Prompt</div>
                                <div style="font-size: 22px; font-weight: 700;">\${this.formatBenchmarkNumber(selectedToolCount.mean, 1)}</div>
                            </div>
                            <div style="background: var(--bg-secondary); padding: 12px; border-radius: 6px;">
                                <div style="font-size: 12px; color: var(--text-secondary);">Tool Count Range</div>
                                <div style="font-size: 22px; font-weight: 700;">\${this.formatBenchmarkNumber(selectedToolCount.min, 0)}-\${this.formatBenchmarkNumber(selectedToolCount.max, 0)}</div>
                            </div>
                            <div style="background: var(--bg-secondary); padding: 12px; border-radius: 6px;">
                                <div style="font-size: 12px; color: var(--text-secondary);">Tokens Saved</div>
                                <div style="font-size: 22px; font-weight: 700;">\${this.formatBenchmarkInteger(analysis.totalEstimatedTokensSaved || tokenSavings.total)}</div>
                            </div>
                            <div style="background: var(--bg-secondary); padding: 12px; border-radius: 6px;">
                                <div style="font-size: 12px; color: var(--text-secondary);">Avg Savings</div>
                                <div style="font-size: 22px; font-weight: 700;">\${this.formatBenchmarkNumber(analysis.averageEstimatedPercentSaved || percentSavings.mean, 1)}%</div>
                            </div>
                        </div>
                        \${topPrompts.length > 0 ? \`
                            <details style="font-size: 13px; color: var(--text-secondary);">
                                <summary style="cursor: pointer; color: var(--text-primary); font-weight: 600;">Top token-saving prompts</summary>
                                <div style="margin-top: 10px; display: grid; gap: 8px;">
                                    \${topPrompts.slice(0, 5).map(prompt => \`
                                        <div style="display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: 10px; align-items: center; padding: 8px; background: var(--bg-secondary); border-radius: 4px;">
                                            <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">\${this.formatTestLabel(prompt, prompt.testName || prompt.testId || 'Unknown prompt')}</span>
                                            <span>\${this.formatBenchmarkInteger(prompt.selectedToolCount)} tools</span>
                                            <span>\${this.formatBenchmarkInteger(prompt.estimatedTokensSaved)} tokens saved</span>
                                        </div>
                                    \`).join('')}
                                </div>
                            </details>
                        \` : ''}
                    </div>
                \`;
            }

            formatBenchmarkNumber(value, decimals = 1) {
                const numberValue = Number(value);
                return Number.isFinite(numberValue) ? numberValue.toFixed(decimals) : (0).toFixed(decimals);
            }

            formatBenchmarkInteger(value) {
                const numberValue = Number(value);
                return Number.isFinite(numberValue) ? Math.round(numberValue).toLocaleString() : '0';
            }

            setDynamicToolsStatsButtonEnabled(enabled) {
                const button = document.getElementById('viewDynamicToolsStats');
                if (button) {
                    button.disabled = !enabled;
                    button.title = enabled
                        ? 'View dynamic tool count and token-saving statistics'
                        : 'Available after a benchmark run completes';
                }
            }

            showDynamicToolsStats() {
                if (!this.currentResults) {
                    return;
                }

                const resultsSection = document.getElementById('resultsSection');
                const panel = document.getElementById('dynamicToolsStatsPanel');

                if (resultsSection) {
                    resultsSection.style.display = 'block';
                }

                if (panel) {
                    panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    panel.style.outline = '2px solid #2c7be5';
                    panel.style.outlineOffset = '2px';
                    setTimeout(() => {
                        panel.style.outline = '';
                        panel.style.outlineOffset = '';
                    }, 1600);
                }
            }

            /**
             * Render filtered results based on filter type
             */
            renderFilteredResults(results, filter) {
                return results.testSuiteResults
                    .map(
                        suite => {
                            // Filter tests based on filter type
                            const filteredTests = suite.testResults.filter(test => {
                                if (filter === 'all') return true;
                                if (filter === 'passed') return test.success;
                                if (filter === 'failed') return !test.success;
                                return true;
                            });

                            // Skip suite if no tests match the filter
                            if (filteredTests.length === 0) return '';

                            const totalTests = suite.stats?.totalTests || suite.testResults.length || 0;
                            const passRate = totalTests > 0 ? ((suite.stats.passedTests / totalTests) * 100).toFixed(1) : '0.0';

                            return \`
                                <div style="border: 1px solid var(--border-color); border-radius: 6px; margin: 10px 0; overflow: hidden;">
                                    <div style="background: var(--bg-secondary); padding: 15px; font-weight: bold; cursor: pointer;" onclick="this.nextElementSibling.style.display = this.nextElementSibling.style.display === 'none' ? 'block' : 'none'">
                                        \${suite.suiteName} - \${passRate}% pass rate
                                    </div>
                                    <div style="padding: 15px; display: none;">
                                        \${filteredTests.map(test => \`
                                            <div style="padding: 8px; margin: 5px 0; border-radius: 4px; background: \${test.success ? '#d4edda' : '#f8d7da'}; border-left: 4px solid \${test.success ? '#28a745' : '#dc3545'};">
                                                <strong>\${this.formatTestLabel(test, test.testName)}</strong><br>
                                                <small>\${test.testId} | Score: \${test.score}/\${test.maxScore} | Duration: \${test.duration}ms</small>
                                                \${test.errors.length > 0 ? \`<br><small style="color: #dc3545;">Errors: \${test.errors.join(', ')}</small>\` : ''}
                                            </div>
                                        \`).join('')}
                                    </div>
                                </div>
                            \`;
                        }
                    )
                    .join('');
            }

            showAbout() {
                // Get actual test counts from framework
                var suiteInfo = '';
                var totalTests = 0;
                var fw = this.benchmarkManager && this.benchmarkManager.framework;
                if (fw && fw.testSuites) {
                    var suiteNames = {
                        'automatic_simple': 'Automatic Simple Tests',
                        'automatic_complex': 'Automatic Complex Tests',
                        'manual_suite': 'Manual Tests',
                        'manual_complex': 'Manual Complex Tests',
                    };
                    
                    for (var id in suiteNames) {
                        var suite = fw.testSuites.get(id);
                        if (suite) {
                            var count = suite.getTestCount();
                            totalTests += count;
                            suiteInfo += '\\n- ' + suiteNames[id] + ' (' + count + ' tests)';
                        }
                    }
                } else {
                    // Fallback if framework not available
                    totalTests = 0;
                    suiteInfo = '\\n- Test counts unavailable (framework not loaded)';
                }
                
                alert('CodeXomics Benchmark v1.0.0\\n\\nLLM Instruction Following Benchmark — comprehensive testing framework for LLM instruction following capabilities.\\n\\n• 4 active test suites\\n• ' + totalTests + ' individual tests\\n• Advanced statistical analysis\\n• Professional reporting\\n\\nActive Test Suites:' + suiteInfo);
            }

            downloadJSON(data, filename) {
                try {
                    // Use safe serialization to handle circular references
                    const cleanData = this.cleanDataForExport(data);
                    const jsonString = this.safeJSONStringify(cleanData, 2);
                    const blob = new Blob([jsonString], {type: 'application/json'});
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = filename + '.json';
                    a.click();
                    URL.revokeObjectURL(url);
                } catch (error) {
                    console.error('Download failed:', error);
                    throw new Error('Failed to serialize data for download: ' + error.message);
                }
            }
        }

        // Initialize
        const benchmarkApp = new BenchmarkApp();
        window.benchmarkApp = benchmarkApp;
    </script>
</body>
</html>`;
  }

  /**
   * Setup window event handlers
   */
  setupWindowEventHandlers() {
    if (!this.window) return;

    // Handle window close
    this.window.addEventListener('beforeunload', () => {
      if (this.isRunning) {
        this.stopMainWindowBenchmark();
      }
    });

    // Make framework available to window
    this.window.benchmarkFramework = this.framework;
  }

  /**
   * Setup main window event handlers
   */
  setupEventHandlers() {
    // Make framework available on main window for disk data loading
    if (this.framework && !window.benchmarkFramework) {
      window.benchmarkFramework = this.framework;
    }

    // Listen for benchmark events
    window.addEventListener('benchmark-complete', event => {
      this.onBenchmarkComplete(event.detail);
    });

    window.addEventListener('benchmark-error', event => {
      this.onBenchmarkError(event.detail);
    });

    this._benchmarkStateChangedHandler = event => {
      const detail = event?.detail || {};
      if (detail.state) {
        this.setRunState(detail.state);
      }
      this.syncRunControlButtons();
    };
    window.addEventListener('benchmark-state-changed', this._benchmarkStateChangedHandler);

    // Setup export button handlers when DOM is ready
    document.addEventListener('DOMContentLoaded', () => {
      this.setupExportButtonHandlers();
    });

    // If DOM is already loaded, setup immediately
    if (document.readyState === 'loading') {
      // DOM is still loading
    } else {
      // DOM is already loaded
      setTimeout(() => this.setupExportButtonHandlers(), 100);
    }
  }

  /**
   * Setup export button event handlers
   */
  setupExportButtonHandlers() {
    // Export buttons are wired inside setupBenchmarkInterfaceHandlers() when the
    // interface DOM is mounted. Keep this hook idempotent and ensure the global
    // reference is available.
    window.benchmarkUI = this;
  }

  /**
   * Handle benchmark completion
   */
  onBenchmarkComplete(results) {
    this.currentResults = results;
    this.syncResultActionButtons();
    console.log('Benchmark completed:', results);
  }

  /**
   * Dynamically update suite test counts from the framework's actual suite data
   * This ensures the UI always shows accurate counts even when suites are expanded
   */
  updateDynamicSuiteCounts(doc = document) {
    if (!this.framework || !this.framework.testSuites || this.framework.testSuites.size === 0) {
      console.log('📋 [UI] Framework suites not yet loaded, will update counts when available');
      // Retry after a short delay to allow suites to initialize
      setTimeout(() => this.updateDynamicSuiteCounts(doc), 500);
      return;
    }

    const suiteCountMap = {
      automatic_simple: { id: 'count-automatic_simple' },
      automatic_complex: { id: 'count-automatic_complex' },
      manual_suite: { id: 'count-manual_suite' },
      manual_complex: { id: 'count-manual_complex' },
    };

    let updatedCount = 0;
    for (const [suiteId, config] of Object.entries(suiteCountMap)) {
      const suite = this.framework.testSuites.get(suiteId);
      if (suite) {
        const count = suite.getTestCount();
        const element = doc.getElementById(config.id);
        if (element) {
          // Preserve custom subset selection count if the user already configured this suite
          const customSelection =
            doc === document && this.selectedTests && Object.prototype.hasOwnProperty.call(this.selectedTests, suiteId)
              ? this.selectedTests[suiteId]
              : null;
          if (doc === document) {
            this.setSuiteCount(element, customSelection?.length ?? count, count);
          } else {
            element.textContent = `(${count} tests)`;
          }
          console.log(`📋 [UI] Updated ${suiteId} count to ${count}`);
          updatedCount++;
        }
      }
    }

    // Also update the suite names in the suite objects with actual counts
    if (updatedCount > 0) {
      for (const [suiteId, baseName] of Object.entries(BenchmarkUI.SUITE_NAMES)) {
        const suite = this.framework.testSuites.get(suiteId);
        if (suite) {
          suite.suiteName = `${baseName} (${suite.getTestCount()})`;
        }
      }
    }

    console.log(`📋 [UI] Successfully updated ${updatedCount} suite counts`);
  }

  /**
   * Handle benchmark error
   */
  onBenchmarkError(error) {
    console.error('Benchmark error:', error);
  }
}

// Make available globally
window.BenchmarkUI = BenchmarkUI;

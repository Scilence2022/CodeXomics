class ChatBenchmarkCommands {
  // ============================================================
  // Benchmark Tools
  // ============================================================

  /**
   * Helper to get benchmarkManager from app or window global.
   */
  static _getBenchmarkManager(chat) {
    return (chat.app && chat.app.benchmarkManager) || window.benchmarkManager || null;
  }

  /**
   * Open the benchmark interface.
   */
  static async openBenchmark(chat, _parameters = {}) {
    let bm = chat._getBenchmarkManager();
    if (!bm) {
      // Benchmark modules not yet loaded — initialize on demand via the app
      if (chat.app && typeof chat.app.initializeBenchmarkSystemOnDemand === 'function') {
        try {
          bm = await chat.app.initializeBenchmarkSystemOnDemand();
        } catch (e) {
          console.error('[openBenchmark] On-demand initialization failed:', e);
          return { success: false, error: 'Failed to initialize benchmark system: ' + e.message };
        }
      } else {
        return { success: false, error: 'Benchmark system not available. Please open it manually from the menu.' };
      }
    }
    await bm.showBenchmarkInterface();
    return { success: true, message: 'Benchmark interface opened' };
  }

  /**
   * Start a benchmark run with the given options.
   */
  static async startBenchmark(chat, parameters = {}) {
    let bm = chat._getBenchmarkManager();
    if (!bm) {
      // Benchmark modules not yet loaded — initialize on demand via the app
      if (chat.app && typeof chat.app.initializeBenchmarkSystemOnDemand === 'function') {
        try {
          bm = await chat.app.initializeBenchmarkSystemOnDemand();
        } catch (e) {
          console.error('[startBenchmark] On-demand initialization failed:', e);
          return { success: false, error: 'Failed to initialize benchmark system: ' + e.message };
        }
      } else {
        return { success: false, error: 'Benchmark system not available. Please open it manually from the menu.' };
      }
    }

    // Wait for initialization
    await bm.waitForInitialization();

    const suites = parameters.suites || ['automatic_simple', 'automatic_complex'];
    const timeout = parameters.timeout !== undefined ? parameters.timeout : 120000;
    const testDelay = parameters.test_delay !== undefined ? parameters.test_delay : 0;
    const generateReport = parameters.generate_report !== undefined ? parameters.generate_report : true;
    const includeCharts = parameters.include_charts !== undefined ? parameters.include_charts : true;
    const includeRawData = parameters.include_raw_data !== undefined ? parameters.include_raw_data : false;
    const includeLLMInteractions =
      parameters.include_llm_interactions !== undefined ? parameters.include_llm_interactions : true;
    const llmInteractionsFailedOnly =
      parameters.llm_interactions_failed_only !== undefined ? parameters.llm_interactions_failed_only : false;
    const stopOnError = parameters.stop_on_error !== undefined ? parameters.stop_on_error : false;
    const harnessMode = parameters.harness_mode || 'production-parity';
    if (!['production-parity', 'oracle-assisted'].includes(harnessMode)) {
      return {
        success: false,
        error: `Unknown harness_mode '${harnessMode}'. Use 'production-parity' or 'oracle-assisted'.`,
      };
    }

    // Open the interface first so the user can see progress
    try {
      await bm.showBenchmarkInterface();
    } catch (_e) {
      // Non-fatal — continue even if UI open fails
    }

    // Pre-configure the UI form to match programmatic options, then delegate to the
    // UI's own startMainWindowBenchmark() so it owns the running-state, timers,
    // progress bar, and results display — avoiding the postMessage DataCloneError.
    setTimeout(() => {
      try {
        const setSelectValueSafely = (selectEl, rawVal, labelPrefix) => {
          if (!selectEl) return;
          const strVal = String(rawVal);
          const hasOption = Array.from(selectEl.options).some(opt => opt.value === strVal);
          if (!hasOption) {
            const customOpt = document.createElement('option');
            customOpt.value = strVal;
            customOpt.textContent = `${labelPrefix} (${strVal}ms)`;
            selectEl.appendChild(customOpt);
          }
          selectEl.value = strVal;
        };

        // Clear any leftover per-suite manual test subset selection from prior UI sessions
        if (bm.ui) {
          bm.ui.selectedTests = {};
        }

        // Suite checkboxes
        const allSuiteIds = ['automatic_simple', 'automatic_complex', 'manual_suite', 'manual_complex'];
        for (const id of allSuiteIds) {
          const cb = document.getElementById(`suite-${id}`);
          if (cb) cb.checked = suites.includes(id);
        }
        // Timeout (-1 signals individual-test timeouts)
        const timeoutEl = document.getElementById('testTimeout');
        setSelectValueSafely(timeoutEl, timeout === null ? '-1' : timeout, 'Custom timeout');
        // Delay between batches
        const testDelayEl = document.getElementById('testDelay');
        setSelectValueSafely(testDelayEl, testDelay, 'Custom delay');
        // Report options
        const reportEl = document.getElementById('generateReport');
        if (reportEl) {
          reportEl.checked = generateReport;
          reportEl.dispatchEvent(new Event('change'));
        }
        const chartsEl = document.getElementById('includeCharts');
        if (chartsEl) chartsEl.checked = includeCharts;
        const rawDataEl = document.getElementById('includeRawData');
        if (rawDataEl) rawDataEl.checked = includeRawData;
        const includeLLMEl = document.getElementById('includeLLMInteractions');
        if (includeLLMEl) {
          includeLLMEl.checked = includeLLMInteractions;
          includeLLMEl.dispatchEvent(new Event('change'));
        }
        const failedOnlyEl = document.getElementById('llmInteractionsFailedOnly');
        if (failedOnlyEl) failedOnlyEl.checked = llmInteractionsFailedOnly;
        const stopOnErrorEl = document.getElementById('stopOnError');
        if (stopOnErrorEl) stopOnErrorEl.checked = stopOnError;
        const harnessModeEl = document.getElementById('benchmarkHarnessMode');
        if (harnessModeEl) harnessModeEl.value = harnessMode;

        // Trigger via the UI so it handles running-state, elapsed timer, and results display
        if (bm.ui && typeof bm.ui.startMainWindowBenchmark === 'function') {
          bm.ui.startMainWindowBenchmark();
        } else {
          console.warn(
            '[startBenchmark] BenchmarkUI.startMainWindowBenchmark not available — falling back to direct run'
          );
          bm.framework
            .runAllBenchmarks({
              suites,
              timeout,
              testDelay,
              generateReport,
              includeCharts,
              includeRawData,
              includeLLMInteractions,
              llmInteractionsFailedOnly,
              stopOnError,
              harnessMode,
            })
            .catch(err => console.error('[startBenchmark] Fallback run error:', err));
        }
      } catch (e) {
        console.error('[startBenchmark] Failed to configure and start benchmark via UI:', e);
      }
    }, 250);

    return {
      success: true,
      message: `Benchmark starting with suites: ${suites.join(', ')} (${harnessMode})`,
      suites,
      harness_mode: harnessMode,
    };
  }

  /**
   * Stop the currently running benchmark.
   */
  static async stopBenchmark(chat, _parameters = {}) {
    const bm = chat._getBenchmarkManager();
    if (!bm || !bm.framework) {
      return { success: false, error: 'Benchmark system not available' };
    }
    if (!bm.framework.isRunning) {
      return { success: false, error: 'No benchmark is currently running' };
    }
    if (bm.ui && typeof bm.ui.stopMainWindowBenchmark === 'function') {
      bm.ui.stopMainWindowBenchmark();
    } else {
      bm.framework.stopBenchmark();
    }
    return { success: true, message: 'Benchmark stopped' };
  }

  /**
   * Pause the currently running benchmark.
   */
  static async pauseBenchmark(chat, _parameters = {}) {
    const bm = chat._getBenchmarkManager();
    if (!bm || !bm.framework) {
      return { success: false, error: 'Benchmark system not available' };
    }
    if (!bm.framework.isRunning) {
      return { success: false, error: 'No benchmark is currently running' };
    }
    if (bm.ui && typeof bm.ui.pauseMainWindowBenchmark === 'function') {
      bm.ui.pauseMainWindowBenchmark();
    } else {
      bm.framework.pauseBenchmark();
    }
    return { success: true, message: 'Benchmark paused' };
  }

  /**
   * Resume a paused benchmark.
   */
  static async resumeBenchmark(chat, _parameters = {}) {
    const bm = chat._getBenchmarkManager();
    if (!bm || !bm.framework) {
      return { success: false, error: 'Benchmark system not available' };
    }
    if (!bm.framework.isPaused) {
      return { success: false, error: 'No benchmark is paused' };
    }
    if (bm.ui && typeof bm.ui.resumeMainWindowBenchmark === 'function') {
      bm.ui.resumeMainWindowBenchmark();
    } else {
      bm.framework.resumeBenchmark();
    }
    return { success: true, message: 'Benchmark resumed' };
  }

  /**
   * Get benchmark results/history.
   */
  static async getBenchmarkResults(chat, parameters = {}) {
    const bm = chat._getBenchmarkManager();
    if (!bm || !bm.framework) {
      return { success: false, error: 'Benchmark system not available' };
    }

    const history = bm.framework.getBenchmarkHistory();
    if (!history || history.length === 0) {
      return { success: false, error: 'No benchmark history available. Run a benchmark first.' };
    }

    // If a specific index requested
    if (parameters.index !== undefined) {
      const idx = parameters.index === -1 ? history.length - 1 : parameters.index;
      const run = history[idx];
      if (!run) {
        return { success: false, error: `No benchmark run at index ${parameters.index}` };
      }
      return {
        success: true,
        totalRuns: history.length,
        run: {
          index: idx,
          date: new Date(run.startTime).toLocaleString(),
          duration: Math.round(run.duration / 1000),
          successRate: run.overallStats.overallSuccessRate.toFixed(1),
          totalTests: run.overallStats.totalTests,
          passedTests: run.overallStats.passedTests,
          failedTests: run.overallStats.failedTests,
          suites: run.options && run.options.suites ? run.options.suites : [],
        },
      };
    }

    // Return summary statistics
    const stats = bm.getBenchmarkStatistics();
    return {
      success: true,
      totalRuns: history.length,
      latestRun: stats ? stats.latestRun : null,
      averageSuccessRate: stats ? Number(stats.averageSuccessRate.toFixed(1)) : null,
      runs: history.map((run, idx) => ({
        index: idx,
        date: new Date(run.startTime).toLocaleString(),
        duration: Math.round(run.duration / 1000),
        successRate: run.overallStats.overallSuccessRate.toFixed(1),
        totalTests: run.overallStats.totalTests,
        passedTests: run.overallStats.passedTests,
      })),
    };
  }

  /**
   * Get the current status of the benchmark system.
   */
  static async getBenchmarkStatus(chat, _parameters = {}) {
    const bm = chat._getBenchmarkManager();
    if (!bm) {
      return {
        success: true,
        initialized: false,
        frameworkReady: false,
        isRunning: false,
        isPaused: false,
        testSuitesLoaded: 0,
        totalRuns: 0,
        message: 'Benchmark system not yet initialized. Open the benchmark panel to initialize.',
      };
    }

    const systemStatus = bm.getSystemStatus();
    const history = bm.framework ? bm.framework.getBenchmarkHistory() : [];
    const isRunning = !!(bm.framework && bm.framework.isRunning);
    const isPaused = !!(bm.framework && bm.framework.isPaused);

    return {
      success: true,
      initialized: systemStatus.initialized,
      frameworkReady: systemStatus.frameworkReady,
      uiReady: systemStatus.uiReady,
      isRunning,
      isPaused,
      testSuitesLoaded: systemStatus.testSuitesLoaded,
      totalRuns: history.length,
    };
  }

  /**
   * Export benchmark results in the specified format.
   */
  static async exportBenchmarkResults(chat, parameters = {}) {
    const bm = chat._getBenchmarkManager();
    if (!bm || !bm.framework) {
      return { success: false, error: 'Benchmark system not available' };
    }

    const history = bm.framework.getBenchmarkHistory();
    if (!history || history.length === 0) {
      return { success: false, error: 'No benchmark results available to export. Run a benchmark first.' };
    }

    const format = (parameters.format || 'json').toLowerCase();
    const llmInteractionsFailedOnly =
      parameters.llm_interactions_failed_only !== undefined ? parameters.llm_interactions_failed_only : false;
    const validFormats = ['json', 'csv', 'html'];
    if (!validFormats.includes(format)) {
      return { success: false, error: `Invalid format '${format}'. Supported formats: json, csv, html` };
    }

    try {
      const exportedContent = await bm.framework.exportResults(format, { llmInteractionsFailedOnly });
      const stamp = new Date().toISOString().slice(0, 19).replace(/:/g, '-');
      const mimeMap = {
        json: 'application/json',
        csv: 'text/csv;charset=utf-8',
        html: 'text/html;charset=utf-8',
      };
      const filename = `benchmark-results-${stamp}.${format}`;

      // Trigger download in browser/Electron renderer context
      if (typeof document !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined') {
        const blob = new Blob([exportedContent], { type: mimeMap[format] || 'text/plain' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.click();
        URL.revokeObjectURL(url);
      }

      return {
        success: true,
        format,
        filename,
        bytes: typeof exportedContent === 'string' ? new TextEncoder().encode(exportedContent).length : 0,
        message: `Benchmark results exported as ${format} (${filename})`,
      };
    } catch (err) {
      return { success: false, error: `Export failed: ${err.message}` };
    }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ChatBenchmarkCommands;
} else {
  window.ChatBenchmarkCommands = ChatBenchmarkCommands;
}

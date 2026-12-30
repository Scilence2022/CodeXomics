/* eslint-disable no-new-func */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import I18nManager from '../../src/renderer/modules/I18nManager.js';
import chineseUI from '../../src/locales/zh-CN/ui.json';
import '../../src/renderer/modules/BenchmarkStatistics.js';
import '../../src/renderer/modules/BenchmarkReportGenerator.js';
import '../../src/renderer/modules/benchmark-suites/BenchmarkEvaluatorBase.js';
import '../../src/renderer/modules/benchmark-suites/StrictAutomaticEvaluator.js';
import '../../src/renderer/modules/LLMBenchmarkFramework.js';
import '../../src/renderer/modules/BenchmarkUI.js';
import '../../src/renderer/modules/BenchmarkManager.js';

function createMockSuite(suiteId, suiteName, tests) {
  return {
    suiteId,
    suiteName,
    getName: () => suiteName,
    getTests: () => tests,
    getTestCount: () => tests.length,
  };
}

function createMockChatManager() {
  return {
    llmConfigManager: {
      isConfigured: () => true,
      providers: { openai: { name: 'OpenAI', enabled: true, model: 'gpt-4o' } },
      getTemperature: () => 0.3,
    },
    getChatboxModelSelection: () => ({ providerKey: 'openai', model: 'gpt-4o' }),
    agentSystemEnabled: false,
    isSmartExecutionEnabled: false,
    clearChat: vi.fn(),
    clearExecutionData: vi.fn(),
    addThinkingMessage: vi.fn(),
    updateThinkingMessage: vi.fn(),
    setWorkingDirectory: vi.fn().mockResolvedValue({ success: true, current_directory: '/tmp' }),
    conversationState: { isProcessing: false, aborted: false, currentRequestId: null },
  };
}

describe('BenchmarkUI options, controls, modals, and cleanup', () => {
  let framework;
  let ui;

  beforeEach(() => {
    document.body.innerHTML = '';
    localStorage.clear();
    delete window.configManager;
    delete window.electronAPI;
    vi.spyOn(window, 'alert').mockImplementation(() => {});

    framework = new window.LLMBenchmarkFramework(createMockChatManager());
    framework.testSuites.clear();
    framework.registerTestSuite(
      'automatic_simple',
      createMockSuite('automatic_simple', 'Automatic Simple Tests', [
        { id: 'simple_1', number: 1, name: 'Find gene', description: 'Search lacZ gene', maxScore: 5 },
        { id: 'simple_2', number: 2, name: 'Zoom region', description: 'Zoom to 1000-2000', maxScore: 5 },
      ])
    );
    framework.registerTestSuite(
      'automatic_complex',
      createMockSuite('automatic_complex', 'Automatic Complex Tests', [
        { id: 'complex_1', number: 1, name: 'Multi-step', description: 'Workflow test', maxScore: 10 },
      ])
    );

    ui = new window.BenchmarkUI(framework);
    ui.showBenchmarkInterface();
  });

  afterEach(() => {
    if (ui) {
      ui.closeBenchmarkInterface();
    }
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
    document.documentElement.lang = 'en';
    vi.restoreAllMocks();
  });

  it.each(['toolbar', 'header'])('keeps a running panel live when hidden from the %s', source => {
    const panel = document.getElementById('benchmarkInterface');
    document.body.insertAdjacentHTML(
      'afterbegin',
      '<button id="benchmarkBtn"></button><span id="benchmarkRunStatus" hidden></span>'
    );
    const button = document.getElementById('benchmarkBtn');
    const stop = vi.spyOn(ui, 'stopMainWindowBenchmark');
    ui.setRunState('running');
    ui.isRunning = true;
    framework.totalTestCount = 3;

    if (source === 'header') {
      panel.querySelector('.hide-benchmark-btn').click();
    } else {
      ui.showBenchmarkInterface({ toggle: true });
    }
    const footer = document.getElementById('benchmarkRunStatus');
    expect(footer.hidden).toBe(false);
    expect(footer.textContent).toContain('Running');
    expect(footer.dataset.state).toBe('running');
    expect(panel.style.display).toBe('none');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    ui.updateIndividualTestCount({ success: true });
    ui.updateHeaderStatus();
    expect(footer.textContent).toContain('1/3 (33%) · ✓ 1 · ✗ 0');
    ui.setRunState('paused');
    expect(footer.dataset.state).toBe('paused');
    ui.setRunState('running');
    expect(footer.dataset.state).toBe('running');

    ui.showBenchmarkInterface({ toggle: true });
    expect(footer.hidden).toBe(true);
    expect(document.getElementById('benchmarkInterface')).toBe(panel);
    expect(panel.style.display).toBe('block');
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(panel.querySelector('#completedTests').textContent).toBe('1/3');
    expect(ui.isRunning).toBe(true);
    expect(stop).not.toHaveBeenCalled();
  });

  it('follows the interface language on open and during a run without resetting the panel', async () => {
    ui.closeBenchmarkInterface();
    const i18n = new I18nManager();
    vi.stubGlobal('i18nManager', i18n);
    i18n.commitLanguage('zh-CN', { ui: chineseUI }, {});
    ui.showBenchmarkInterface();

    const element = id => document.getElementById(id);
    const panel = element('benchmarkInterface');
    expect(element('benchmarkHarnessMode')).toBeNull();
    expect(panel.textContent).not.toContain('Oracle');
    expect(panel.querySelector('.title-text').textContent).toBe('CodeXomics 基准测试');
    expect(element('startBenchmark').textContent).toContain('开始基准测试');
    expect(element('defaultFileDirectory').placeholder).toBe('留空以使用当前工作目录…');
    expect(element('count-automatic_simple').textContent).toBe('（2 项测试）');
    expect(element('benchmarkHeaderStatus')).toBeNull();

    element('testTimeout').value = '15000';
    element('defaultFileDirectory').value = '/tmp/test-data';
    ui.openTestSelectionModal('automatic_simple');
    const [firstTest] = document.querySelectorAll('#testSelectionList input');
    firstTest.click();
    expect(element('testSelectionCount').textContent).toBe('已选 1/2 项');
    expect(element('testSelectionTitle').textContent).toContain('简单自动测试');
    element('saveTestSelectionBtn').click();

    framework.isPaused = true;
    ui.setRunState('paused');
    ui.syncRunControlButtons();
    ui.updateMainWindowProgress(0.5, 'automatic_simple');
    ui.updateModelInfo();
    expect(element('pauseBenchmark').textContent).toContain('继续');
    expect(element('count-automatic_simple').textContent).toBe('（1/2 项测试）');

    ui.displayMainWindowResults({
      duration: 1000,
      overallStats: {
        overallSuccessRate: 100,
        passedTests: 1,
        totalTests: 1,
        scoreStats: { percentage: { mean: 100 } },
      },
      testSuiteResults: [],
    });
    const failedFilter = element('filterFailed');
    failedFilter.click();
    await vi.waitFor(() => {
      expect(failedFilter.textContent).toBe('失败 (0)');
      expect(element('filteredResults').textContent).toBe('没有符合筛选条件的测试。');
    });

    i18n.commitLanguage('en', {}, {});
    expect(element('benchmarkInterface')).toBe(panel);
    expect(panel.querySelector('.title-text').textContent).toBe('CodeXomics Benchmark');
    expect(element('pauseBenchmark').textContent).toContain('Resume');
    expect(element('pauseBenchmark').title).toBe('Resume benchmark execution');
    expect(element('currentSuite').textContent).toBe('Automatic Simple Tests');
    expect(element('currentModel').textContent).toBe('gpt-4o');
    expect(element('currentAgentMode').textContent).toBe('Disabled');
    expect(element('testTimeout').value).toBe('15000');
    expect(element('defaultFileDirectory').value).toBe('/tmp/test-data');
    expect(element('count-automatic_simple').textContent).toBe('(1/2 tests)');
    expect(ui.selectedTests.automatic_simple).toEqual(['simple_2']);
    expect(failedFilter.textContent).toBe('Failed (0)');
    expect(failedFilter.classList.contains('active')).toBe(true);
    i18n.disconnect();
  });

  it('wires all export and run control buttons and keeps result actions disabled until results exist', () => {
    expect(typeof document.getElementById('startBenchmark').onclick).toBe('function');
    expect(typeof document.getElementById('pauseBenchmark').onclick).toBe('function');
    expect(typeof document.getElementById('stopBenchmark').onclick).toBe('function');
    expect(typeof document.getElementById('exportResults').onclick).toBe('function');
    expect(typeof document.getElementById('exportCSVReport').onclick).toBe('function');
    expect(typeof document.getElementById('exportHTMLReport').onclick).toBe('function');
    expect(typeof document.getElementById('exportLLMInteractions').onclick).toBe('function');

    expect(document.getElementById('pauseBenchmark').disabled).toBe(true);
    expect(document.getElementById('stopBenchmark').disabled).toBe(true);
    expect(document.getElementById('exportResults').disabled).toBe(true);
    expect(document.getElementById('exportCSVReport').disabled).toBe(true);
    expect(document.getElementById('exportHTMLReport').disabled).toBe(true);
    expect(document.getElementById('exportLLMInteractions').disabled).toBe(true);
    expect(document.getElementById('concurrency').disabled).toBe(true);
    expect(document.getElementById('defaultFileDirectory').value).toBe('');
  });

  it('disables dependent checkboxes when parent options are unchecked', () => {
    const generateReport = document.getElementById('generateReport');
    const includeCharts = document.getElementById('includeCharts');
    const includeRawData = document.getElementById('includeRawData');
    const includeLLM = document.getElementById('includeLLMInteractions');
    const failedOnly = document.getElementById('llmInteractionsFailedOnly');

    generateReport.checked = false;
    generateReport.dispatchEvent(new Event('change'));
    expect(includeCharts.disabled).toBe(true);
    expect(includeRawData.disabled).toBe(true);

    failedOnly.checked = true;
    includeLLM.checked = false;
    includeLLM.dispatchEvent(new Event('change'));
    expect(failedOnly.disabled).toBe(true);
    expect(failedOnly.checked).toBe(false);
  });

  it('blocks starting a benchmark when no suites are selected and leaves export buttons disabled', async () => {
    document.querySelectorAll('input[id^="suite-"]').forEach(cb => {
      cb.checked = false;
    });
    const runSpy = vi.spyOn(framework, 'runAllBenchmarks');

    expect(await ui.startMainWindowBenchmark()).toMatchObject({
      success: false,
      error: expect.stringContaining('select at least one test suite'),
    });
    expect(runSpy).not.toHaveBeenCalled();
    expect(window.alert).not.toHaveBeenCalled();
    expect(document.getElementById('exportResults').disabled).toBe(true);
    expect(document.getElementById('exportLLMInteractions').disabled).toBe(true);
  });

  it('filters tests in Test Selection Modal, preserves custom subset counts, and passes testsBySuite', () => {
    ui.openTestSelectionModal('automatic_simple');

    const search = document.getElementById('testSelectionSearch');
    search.value = 'lacz';
    search.dispatchEvent(new Event('input'));

    const labels = Array.from(document.querySelectorAll('#testSelectionList label'));
    expect(labels.filter(l => l.style.display !== 'none')).toHaveLength(1);

    // Deselect visible (only simple_1)
    document.getElementById('deselectAllTestsBtn').click();
    document.getElementById('saveTestSelectionBtn').click();

    expect(ui.selectedTests.automatic_simple).toEqual(['simple_2']);
    expect(document.getElementById('count-automatic_simple').textContent).toBe('(1/2 tests)');

    // Subsequent dynamic count refresh must not clobber user subset selection
    ui.updateDynamicSuiteCounts(document);
    expect(document.getElementById('count-automatic_simple').textContent).toBe('(1/2 tests)');

    const cfg = ui.getBenchmarkConfiguration();
    expect(cfg.testsBySuite).toEqual({
      automatic_simple: ['simple_2'],
      automatic_complex: ['complex_1'],
    });
  });

  it('passes current directory to showDirectoryDialog and does not open fallback when cancelled', async () => {
    const dirInput = document.getElementById('defaultFileDirectory');
    dirInput.value = '/custom/data/';
    const showDirectoryDialog = vi.fn().mockResolvedValue({ success: true, canceled: true, filePaths: [] });
    window.electronAPI = { showDirectoryDialog };
    const fallbackSpy = vi.spyOn(ui, 'showCustomDirectoryDialog');

    await ui.browseDefaultDirectory();

    expect(showDirectoryDialog).toHaveBeenCalledWith(expect.objectContaining({ defaultPath: '/custom/data/' }));
    expect(fallbackSpy).not.toHaveBeenCalled();
  });


  it('resets progress counters on a second run and renders safe disk-load attributes', async () => {
    document.getElementById('completedTests').textContent = '9';
    document.getElementById('passedTests').textContent = '7';
    document.getElementById('failedTests').textContent = '2';

    vi.spyOn(framework, 'runAllBenchmarks').mockImplementation(async options => {
      framework.totalTestCount = 1;
      options.onTestProgress?.(1, 'simple_1', { status: 'passed', success: true }, 'automatic_simple', 1);
      return {
        startTime: Date.now() - 1000,
        endTime: Date.now(),
        duration: 1000,
        options,
        overallStats: {
          overallSuccessRate: 100,
          passedTests: 1,
          totalTests: 1,
          scoreStats: { percentage: { mean: 100 } },
        },
        testSuiteResults: [
          {
            suiteId: 'automatic_simple',
            suiteName: 'Automatic Simple Tests (1)',
            duration: 1000,
            stats: { totalTests: 1, passedTests: 1, failedTests: 0 },
            testResults: [
              {
                testId: 'simple_1',
                testNumber: 1,
                testName: 'Find <gene>',
                score: 5,
                maxScore: 5,
                duration: 500,
                status: 'passed',
                success: true,
                errors: [],
                llmInteractionDataSummary: {
                  requestProvider: 'openai',
                  requestModel: 'gpt-4o',
                  responseTime: 500,
                  diskPath: "C:\\Users\\alice's\\bench\\interaction.json",
                },
              },
            ],
          },
        ],
      };
    });

    await ui.startMainWindowBenchmark();

    expect(document.getElementById('completedTests').textContent).toBe('1/1');
    expect(document.getElementById('passedTests').textContent).toBe('1');
    expect(document.getElementById('failedTests').textContent).toBe('0');
    expect(document.getElementById('exportResults').disabled).toBe(false);
    expect(document.getElementById('exportCSVReport').disabled).toBe(false);
    expect(document.getElementById('exportHTMLReport').disabled).toBe(false);
    expect(document.getElementById('exportLLMInteractions').disabled).toBe(false);

    expect(document.querySelectorAll('#resultsSummary .benchmark-summary-card')).toHaveLength(5);
    expect(document.querySelector('#resultsSummary .summary-card')).toBeNull();
    expect(document.getElementById('resultsContent').textContent).not.toContain('(1) (1)');

    const diskBtn = document.querySelector('button[data-disk-path]');
    expect(diskBtn).not.toBeNull();
    expect(diskBtn.getAttribute('data-disk-path')).toBe("C:\\Users\\alice's\\bench\\interaction.json");
  });

  it('updates a single benchmark card and keeps diagnostics safe and visible', () => {
    const messages = document.createElement('div');
    messages.id = 'chatMessages';
    document.body.appendChild(messages);
    const progress = framework.displayTestProgress(framework.testSuites.get('automatic_simple'),
      { id: 'simple_1', name: 'Find <gene>', number: 1, instruction: '<img src=x>' }, 1, 2);
    expect(messages.textContent).toContain('Test 1/2');
    expect(messages.textContent).toContain('Running');
    framework.displayTestResult(progress, {
      status: 'failed', duration: 0, score: 2, maxScore: 5, errors: ['Missing <tool>'], warnings: ['Check input'],
    });
    expect(messages.querySelectorAll('.benchmark-chat-card')).toHaveLength(1);
    expect(messages.querySelector('.is-failed').textContent).toContain('2/5');
    expect(messages.textContent).toContain('0 ms');
    expect(messages.textContent).not.toContain('Running');
    expect(messages.textContent).not.toContain('**');
    expect(messages.querySelector('details').previousElementSibling.textContent).toBe('Missing <tool>');
    expect(messages.querySelector('details').textContent).toContain('Check input');
    expect(messages.querySelector('img, tool, gene')).toBeNull();
  });

  it('summarizes earlier failures after the last test clears the chat', () => {
    document.body.insertAdjacentHTML('beforeend', '<div id="chatMessages"></div>');
    framework.displayBenchmarkSummary({
      duration: 2000,
      overallStats: { totalTests: 2, passedTests: 1, failedTests: 1, errorTests: 0, skippedTests: 1, overallSuccessRate: 50 },
      testSuiteResults: [
        { testResults: [{ testId: 'first', errors: ['Missing parameter'] }, { testId: 'skip', status: 'skipped' }] },
        { testResults: [{ testId: 'last', success: true }] },
      ],
    });
    const card = document.querySelector('.benchmark-chat-card');
    expect(card.textContent).toContain('1/2 · 50.0%');
    expect(card.querySelector('details').textContent).toContain('first · Missing parameter');
    expect(card.querySelector('details').textContent).not.toMatch(/skip|last/);
  });

  it('cleans up drag listeners on closeBenchmarkInterface', () => {
    const removeSpy = vi.spyOn(document, 'removeEventListener');
    ui.closeBenchmarkInterface();

    expect(removeSpy).toHaveBeenCalledWith('mousemove', expect.any(Function));
    expect(removeSpy).toHaveBeenCalledWith('mouseup', expect.any(Function));
    expect(ui._dragMouseMoveHandler).toBeNull();
    expect(ui._dragMouseUpHandler).toBeNull();
  });
});

describe('LLMBenchmarkFramework execution controls, and exports', () => {
  it('counts skipped cases toward progress across suites while excluding them from scores', async () => {
    const framework = new window.LLMBenchmarkFramework(createMockChatManager());
    framework.testSuites.clear();
    const suites = ['suite_a', 'suite_b'];
    for (const id of suites) {
      framework.registerTestSuite(id, createMockSuite(id, id, [{ id, name: id, maxScore: 5 }]));
    }
    vi.spyOn(framework, 'runSingleTest').mockImplementation(async (test, suiteId) => ({
      testId: test.id,
      testName: test.name,
      suiteId,
      duration: 0,
      status: suiteId === 'suite_a' ? 'skipped' : 'passed',
      success: suiteId === 'suite_b',
      score: suiteId === 'suite_a' ? 0 : 5,
      maxScore: 5,
      errors: [],
      warnings: [],
      metrics: {},
    }));
    const progress = [];
    const results = await framework.runAllBenchmarks({ suites, onTestProgress: p => progress.push(p) });
    expect(progress).toEqual([0, 0.5, 0.5, 1]);
    expect(results.testSuiteResults[0].stats).toMatchObject({ totalTests: 0, skippedTests: 1 });
    expect(framework.completedTestCount).toBe(2);
  });

  it('enforces stopOnError across tests and suites and computes multi-suite overall progress', async () => {
    const framework = new window.LLMBenchmarkFramework(createMockChatManager());
    framework.testSuites.clear();
    framework.registerTestSuite(
      'suite_a',
      createMockSuite('suite_a', 'Suite A', [
        { id: 'a1', name: 'A1', maxScore: 5 },
        { id: 'a2', name: 'A2', maxScore: 5 },
      ])
    );
    framework.registerTestSuite(
      'suite_b',
      createMockSuite('suite_b', 'Suite B', [{ id: 'b1', name: 'B1', maxScore: 5 }])
    );

    const executed = [];
    const progressValues = [];
    vi.spyOn(framework, 'runSingleTest').mockImplementation(async (test, suiteId) => {
      executed.push(test.id);
      const passed = test.id !== 'a1';
      return {
        testId: test.id,
        testName: test.name,
        suiteId,
        startTime: Date.now(),
        endTime: Date.now(),
        duration: 10,
        status: passed ? 'passed' : 'failed',
        success: passed,
        score: passed ? 5 : 0,
        maxScore: 5,
        errors: passed ? [] : ['Assertion failed'],
        warnings: [],
        metrics: {},
      };
    });

    const results = await framework.runAllBenchmarks({
      suites: ['suite_a', 'suite_b'],
      stopOnError: true,
      onTestProgress: p => progressValues.push(p),
    });

    expect(executed).toEqual(['a1']);
    expect(results.stoppedOnError).toBe(true);
    expect(results.testSuiteResults).toHaveLength(1);
    expect(progressValues[progressValues.length - 1]).toBeCloseTo(1 / 3, 5);
  });

  it('pauses and resumes execution between tests', async () => {
    const framework = new window.LLMBenchmarkFramework(createMockChatManager());
    framework.testSuites.clear();
    framework.registerTestSuite(
      'suite_a',
      createMockSuite('suite_a', 'Suite A', [
        { id: 't1', name: 'T1', maxScore: 5 },
        { id: 't2', name: 'T2', maxScore: 5 },
      ])
    );

    const executed = [];
    vi.spyOn(framework, 'runSingleTest').mockImplementation(async (test, suiteId) => {
      executed.push(test.id);
      if (test.id === 't1') {
        framework.pauseBenchmark();
      }
      return {
        testId: test.id,
        testName: test.name,
        suiteId,
        startTime: Date.now(),
        endTime: Date.now(),
        duration: 5,
        status: 'passed',
        success: true,
        score: 5,
        maxScore: 5,
        errors: [],
        warnings: [],
        metrics: {},
      };
    });

    const runPromise = framework.runAllBenchmarks({ suites: ['suite_a'] });

    // Give t1 time to complete and enter paused state before t2
    await new Promise(resolve => setTimeout(resolve, 180));
    expect(framework.isPaused).toBe(true);
    expect(executed).toEqual(['t1']);

    framework.resumeBenchmark();
    const results = await runPromise;
    expect(executed).toEqual(['t1', 't2']);
    expect(results.overallStats.passedTests).toBe(2);
  });

  it('interrupts long batch delays immediately when stopBenchmark is called', async () => {
    const framework = new window.LLMBenchmarkFramework(createMockChatManager());
    framework.isRunning = true;

    const start = Date.now();
    const delayPromise = framework._interruptibleDelay(60000);
    setTimeout(() => framework.stopBenchmark(), 30);

    const outcome = await delayPromise;
    expect(outcome.interrupted).toBe(true);
    expect(Date.now() - start).toBeLessThan(1000);
  });

  it('exports JSON, CSV, and offline HTML reports without circular references or NaN', async () => {
    const framework = new window.LLMBenchmarkFramework(createMockChatManager());
    framework.testSuites.clear();
    framework.registerTestSuite(
      'automatic_simple',
      createMockSuite('automatic_simple', 'Automatic Simple Tests', [
        { id: 't1', number: 1, name: 'Test 1', maxScore: 5 },
      ])
    );

    vi.spyOn(framework, 'runSingleTest').mockResolvedValue({
      testId: 't1',
      testNumber: 1,
      testName: 'Test <1>',
      suiteId: 'automatic_simple',
      startTime: Date.now() - 200,
      endTime: Date.now(),
      duration: 200,
      status: 'passed',
      success: true,
      score: 5,
      maxScore: 5,
      errors: [],
      warnings: [],
      metrics: { responseTime: 200 },
      llmInteractionDataSummary: {
        testId: 't1',
        requestProvider: 'openai',
        requestModel: 'gpt-4o',
        responseTime: 200,
        analysisIsError: false,
      },
    });

    const results = await framework.runAllBenchmarks({
      suites: ['automatic_simple'],
      generateReport: true,
      includeCharts: true,
      includeRawData: true,
    });

    // Must serialize cleanly even with includeRawData: true
    expect(() => JSON.stringify(results)).not.toThrow();

    const json = framework.exportResults('json');
    expect(() => JSON.parse(json)).not.toThrow();

    const csv = framework.exportResults('csv');
    expect(csv).toContain('"Test <1>"');
    expect(csv).not.toContain('NaN');

    const html = framework.exportResults('html', { includeCharts: true });
    expect(html).not.toContain('cdn.jsdelivr.net');
    expect(html).not.toContain('<p>Detailed analysis content</p>');
    expect(html).toContain('Suite Success Rate (%)');
    expect(html).toContain('Automatic Simple Tests');

    const htmlNoCharts = framework.exportResults('html', { includeCharts: false });
    expect(htmlNoCharts).not.toContain('Suite Success Rate (%)');
  });

  it('excludes ManualComplexSuite in BenchmarkManager.loadTestSuites', () => {
    const src = fs.readFileSync(path.join(process.cwd(), 'src/renderer/modules/BenchmarkManager.js'), 'utf8');
    expect(src).not.toContain("'ManualComplexSuite'");
  });

  it('syncs the Benchmark model selector bidirectionally with ChatBox settings and locks while running', async () => {
    document.body.innerHTML = '';
    vi.spyOn(window, 'alert').mockImplementation(() => {});

    const ChatModelSelectorSrc = fs.readFileSync(
      path.join(process.cwd(), 'src/renderer/modules/ChatModelSelector.js'),
      'utf8'
    );
    const prevChatModelSelector = window.ChatModelSelector;
    new Function(ChatModelSelectorSrc)();

    const settingsValues = {
      chatboxModelType: 'auto',
      chatboxLLMProvider: 'openai',
      chatboxLLMModel: 'gpt-4o',
    };
    const chatBoxSettingsManager = {
      getSetting: (key, fallback) => (key in settingsValues ? settingsValues[key] : fallback),
      setSetting: vi.fn(async (key, value) => {
        settingsValues[key] = value;
        window.dispatchEvent(new CustomEvent('chatbox-settingsChanged', { detail: { ...settingsValues } }));
      }),
    };
    const llmConfigManager = {
      isConfigured: () => true,
      providers: {
        openai: { name: 'OpenAI', enabled: true, model: 'gpt-4o', availableModels: ['gpt-4o', 'gpt-4.1'] },
        anthropic: {
          name: 'Anthropic',
          enabled: true,
          model: 'claude-sonnet-4-6',
          availableModels: ['claude-sonnet-4-6'],
        },
      },
      getTemperature: () => 0.3,
      getRequestModelSelection: (_type, opts = {}) => {
        const providerKey = opts.providerOverride && opts.providerOverride !== 'auto' ? opts.providerOverride : 'openai';
        const model =
          opts.modelOverride && opts.modelOverride !== 'auto'
            ? opts.modelOverride
            : llmConfigManager.providers[providerKey].model;
        return { providerKey, model };
      },
    };
    const syncedChatManager = {
      ...createMockChatManager(),
      llmConfigManager,
      chatBoxSettingsManager,
      getChatboxModelSelection: () =>
        llmConfigManager.getRequestModelSelection('task', {
          modelType: chatBoxSettingsManager.getSetting('chatboxModelType', 'auto'),
          providerOverride: chatBoxSettingsManager.getSetting('chatboxLLMProvider', 'auto'),
          modelOverride: chatBoxSettingsManager.getSetting('chatboxLLMModel', 'auto'),
        }),
    };

    const testFramework = new window.LLMBenchmarkFramework(syncedChatManager);
    const testUi = new window.BenchmarkUI(testFramework);
    try {
      testUi.showBenchmarkInterface();
      await testUi.modelSelector.ready;

      const select = document.getElementById('benchmarkModelSelect');
      const tempSelect = document.getElementById('benchmarkTemperatureSelect');
      expect(select).not.toBeNull();
      expect(select.disabled).toBe(false);
      expect(select.value).toBe('openai::gpt-4o');
      expect(tempSelect).not.toBeNull();
      expect(tempSelect.disabled).toBe(false);
      expect(tempSelect.value).toBe('0.3');
      expect(document.getElementById('currentProvider').textContent).toBe('OpenAI');
      expect(document.getElementById('currentModel').textContent).toBe('gpt-4o');

      // Selecting a model in Benchmark writes the shared ChatBox settings and updates model info.
      select.value = 'anthropic::claude-sonnet-4-6';
      select.dispatchEvent(new Event('change'));
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(settingsValues.chatboxLLMProvider).toBe('anthropic');
      expect(settingsValues.chatboxLLMModel).toBe('claude-sonnet-4-6');
      expect(document.getElementById('currentProvider').textContent).toBe('Anthropic');
      expect(document.getElementById('currentModel').textContent).toBe('claude-sonnet-4-6');

      // Selecting temperature in Benchmark writes chatboxLLMTemperature and syncs back on external updates.
      tempSelect.value = '0.0';
      tempSelect.dispatchEvent(new Event('change'));
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(settingsValues.chatboxLLMTemperature).toBe(0);

      settingsValues.chatboxLLMTemperature = 0.6;
      window.dispatchEvent(new CustomEvent('chatbox-settingsChanged', { detail: { ...settingsValues } }));
      expect(tempSelect.value).toBe('0.6');

      // External ChatBox change updates Benchmark's dropdown and progress display.
      settingsValues.chatboxLLMProvider = 'openai';
      settingsValues.chatboxLLMModel = 'gpt-4.1';
      window.dispatchEvent(new CustomEvent('chatbox-settingsChanged', { detail: { ...settingsValues } }));
      expect(select.value).toBe('openai::gpt-4.1');
      expect(document.getElementById('currentProvider').textContent).toBe('OpenAI');
      expect(document.getElementById('currentModel').textContent).toBe('gpt-4.1');

      // Selector locks while running and unlocks after stopping.
      testUi.isRunning = true;
      testUi.syncRunControlButtons();
      expect(select.disabled).toBe(true);
      expect(tempSelect.disabled).toBe(true);
      testUi.isRunning = false;
      testUi.syncRunControlButtons();
      expect(select.disabled).toBe(false);
      expect(tempSelect.disabled).toBe(false);

      // Closing destroys the model selector cleanly.
      const destroySpy = vi.spyOn(testUi.modelSelector, 'destroy');
      testUi.closeBenchmarkInterface();
      expect(destroySpy).toHaveBeenCalledTimes(1);
      expect(testUi.modelSelector).toBeNull();
    } finally {
      testUi.closeBenchmarkInterface();
      if (prevChatModelSelector === undefined) {
        delete window.ChatModelSelector;
      } else {
        window.ChatModelSelector = prevChatModelSelector;
      }
      document.body.innerHTML = '';
      vi.restoreAllMocks();
    }
  });

  it('syncs workspace-chat:config-changed updates in the genome renderer window', () => {
    const src = fs.readFileSync(path.join(process.cwd(), 'src/renderer/renderer-modular.js'), 'utf8');
    expect(src).toContain("ipcRenderer.on('workspace-chat:config-changed'");
    expect(src).toContain('this.configManager?.loadConfig');
    expect(src).toContain('llmConfig?.loadConfiguration');
    expect(src).toContain('chatBoxSettingsManager?.loadSettings');
  });
});

describe('BenchmarkManager startup lifecycle', () => {
  it('opens with populated counts after loading suites and leaves no startup work after closing', async () => {
    document.body.innerHTML = '';
    vi.spyOn(window, 'alert').mockImplementation(() => {});
    vi.useFakeTimers();
    try {
      await import('../../src/renderer/modules/benchmark-suites/AutomaticSimpleSuite.js');
      await import('../../src/renderer/modules/benchmark-suites/AutomaticComplexSuite.js');
      await import('../../src/renderer/modules/benchmark-suites/CollaborationSuite.js');
      await import('../../src/renderer/modules/benchmark-suites/ScenarioSuite.js');
      const manager = new window.BenchmarkManager(null, createMockChatManager(), null);
      await manager.showBenchmarkInterface();

      expect([...manager.framework.testSuites.keys()]).toEqual([
        'automatic_simple', 'automatic_complex', 'collaboration', ...Object.keys(window.ScenarioSuite.groups),
      ]);
      expect(document.querySelector('[id^="suite-manual"]')).toBeNull();
      const collaboration = document.getElementById('suite-collaboration');
      expect(collaboration.checked).toBe(false);
      expect(document.getElementById('count-collaboration').textContent).toBe('(28 tests)');
      expect(document.getElementById('count-v4_conversation').textContent).toBe('(30 tests)');
      document.getElementById('suite-v4_conversation').click();
      document.getElementById('suite-v4_workspace').click();
      expect(manager.ui.getBenchmarkConfiguration().suites).toEqual(['v4_conversation', 'v4_workspace']);
      collaboration.click();
      expect(manager.ui.getBenchmarkConfiguration().suites).toEqual(['collaboration']);
      document.getElementById('suite-automatic_simple').click();
      expect(collaboration.checked).toBe(false);
      const suiteCount = manager.framework.testSuites.get('automatic_simple').getTestCount();
      expect(suiteCount).toBeGreaterThan(0);
      expect(document.getElementById('count-automatic_simple').textContent).toBe(`(${suiteCount} tests)`);
      expect(document.getElementById('benchmarkHeaderStatus')).toBeNull();

      manager.ui.closeBenchmarkInterface();
      expect(document.getElementById('benchmarkInterface')).toBeNull();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      document.body.innerHTML = '';
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });
});

it('reports only current provider usage and marks incomplete streaming evidence as an estimate', async () => {
  const { default: Config } = await import('../../src/renderer/modules/LLMConfigManager.js');
  const config = Object.create(Config.prototype);
  const requests = [];
  for (const usage of [{ prompt_tokens: 10, completion_tokens: 3 }, { input_tokens: 5, output_tokens: 2 }]) {
    config.fetchWithGuards = async () => ({ usage });
    await config.requestHistoryPayload('', {}, 'test', 'model', {}, {
      onProviderRequest: request => requests.push(request),
    }, false);
  }
  const framework = Object.create(window.LLMBenchmarkFramework.prototype);
  expect(framework.captureTokenUsage(requests)).toEqual({
    promptTokens: 15, completionTokens: 5, totalTokens: 20, estimated: false,
  });
  expect(framework.captureTokenUsage([])).toBeNull();
  framework.chatManager = { isAppGeneratedNotice: () => true };
  expect(framework.analyzeResponseQuality('Get information', 'Recovery exhausted')).toMatchObject({
    isError: true, errorType: 'app_generated_notice', confidence: null,
  });
  const tokenUsage = framework.captureTokenUsage([{ outcome: 'completed', estimatedInputTokens: 78 }]);
  const ui = Object.create(window.BenchmarkUI.prototype);
  const html = ui._renderSummaryInteractionDisplay({ llmInteractionDataSummary: { tokenUsage, analysisConfidence: 2.5 } });
  expect(html).toContain('Token Usage (estimated)');
  expect(html).toContain('Prompt: 78, Completion: N/A, Total: N/A');
  expect(html).toContain('Response heuristic');
  expect(html).not.toContain('✅ OK');
});
